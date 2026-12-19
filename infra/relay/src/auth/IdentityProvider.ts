import { createRemoteJWKSet, jwtVerify } from "jose";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as RelayConfiguration from "../Config.ts";

export class IdentityProviderError extends Schema.TaggedError<IdentityProviderError>()(
  "IdentityProviderError",
  {
    operation: Schema.Literals(["verify_session_token", "verify_oauth_token", "get_user"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Identity provider ${this.operation} failed`;
  }
}

export interface IdentityUserEmails {
  readonly primaryEmail: string | null;
  readonly verifiedEmails: ReadonlyArray<string>;
}

export class IdentityProvider extends Context.Service<
  IdentityProvider,
  {
    readonly verifySessionToken: (
      token: string,
    ) => Effect.Effect<{ readonly sub?: string; readonly aud?: unknown }, IdentityProviderError>;
    readonly verifyOAuthToken: (
      token: string,
    ) => Effect.Effect<{ readonly sub: string }, IdentityProviderError>;
    readonly getUserEmails: (
      userId: string,
    ) => Effect.Effect<IdentityUserEmails, IdentityProviderError>;
  }
>()("t3code-relay/auth/IdentityProvider") {}

const SupabaseAdminUser = Schema.Struct({
  email: Schema.optional(Schema.NullOr(Schema.String)),
  email_confirmed_at: Schema.optional(Schema.NullOr(Schema.String)),
});
const decodeSupabaseAdminUser = Schema.decodeUnknownEffect(SupabaseAdminUser);

/**
 * Supabase Auth access tokens are verified locally against the project's asymmetric signing keys
 * (JWKS). Projects still on the legacy shared HS256 secret publish no JWKS and are refused.
 * Every client (web, desktop, mobile, CLI) holds a Supabase session, so one verifier serves the
 * session and OAuth paths alike.
 */
const makeSupabase = Effect.gen(function* () {
  const config = yield* RelayConfiguration.RelayConfiguration;
  const client = yield* HttpClient.HttpClient;
  const authUrl = `${config.supabaseUrl.replace(/\/+$/u, "")}/auth/v1`;
  const jwks = createRemoteJWKSet(new URL(`${authUrl}/.well-known/jwks.json`));

  const verify = (token: string, operation: "verify_session_token" | "verify_oauth_token") =>
    Effect.tryPromise({
      try: async () => {
        const { payload } = await jwtVerify(token, jwks, {
          issuer: authUrl,
          audience: config.identityAudience,
          algorithms: ["ES256", "RS256", "EdDSA"],
        });
        if (typeof payload.sub !== "string" || payload.sub.length === 0) {
          throw new Error("Supabase token has no subject.");
        }
        // Anonymous Supabase sessions must never link environments.
        if (payload.is_anonymous === true) {
          throw new Error("Anonymous Supabase sessions are not accepted.");
        }
        return { sub: payload.sub, aud: payload.aud };
      },
      catch: (cause) => new IdentityProviderError({ operation, cause }),
    });

  return IdentityProvider.of({
    verifySessionToken: Effect.fn("IdentityProvider.verifySessionToken")(function* (token) {
      return yield* verify(token, "verify_session_token");
    }),
    verifyOAuthToken: Effect.fn("IdentityProvider.verifyOAuthToken")(function* (token) {
      const { sub } = yield* verify(token, "verify_oauth_token");
      return { sub };
    }),
    getUserEmails: Effect.fn("IdentityProvider.getUserEmails")(
      function* (userId: string) {
        const secret = Redacted.value(config.supabaseSecretKey);
        const body = yield* HttpClientRequest.get(
          `${authUrl}/admin/users/${encodeURIComponent(userId)}`,
        ).pipe(
          HttpClientRequest.setHeader("apikey", secret),
          HttpClientRequest.bearerToken(secret),
          client.execute,
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.flatMap((response) => response.json),
        );
        const user = yield* decodeSupabaseAdminUser(body);
        const email = user.email?.trim().toLowerCase() || null;
        return {
          primaryEmail: email,
          verifiedEmails: email && user.email_confirmed_at ? [email] : [],
        };
      },
      Effect.mapError((cause) => new IdentityProviderError({ operation: "get_user", cause })),
    ),
  });
});

export const layerSupabase = Layer.effect(IdentityProvider, makeSupabase).pipe(
  Layer.provide(FetchHttpClient.layer),
);
