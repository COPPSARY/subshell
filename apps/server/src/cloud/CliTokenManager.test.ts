import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Terminal from "effect/Terminal";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ExternalLauncher from "../process/externalLauncher.ts";
import * as CliTokenManager from "./CliTokenManager.ts";

const TEST_ENV = {
  T3CODE_SUPABASE_URL: "https://project.supabase.test",
  T3CODE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
};

const provideTestEnv = Effect.provide(
  ConfigProvider.layer(ConfigProvider.fromEnv({ env: TEST_ENV })),
);

const expiredStoredToken = new TextEncoder().encode(
  JSON.stringify({ accessToken: "expired", refreshToken: "refresh-token-1", expiresAtEpochMs: 0 }),
);

const layerSeededSecretStore = ServerSecretStore.layer.pipe(
  Layer.tap((context) =>
    Context.get(context, ServerSecretStore.ServerSecretStore).set(
      "cloud-cli-oauth-token",
      expiredStoredToken,
    ),
  ),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-cli-token-manager-" })),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  Layer.orDie,
);

const provideRefreshManager = (
  httpClient: HttpClient.HttpClient,
  secrets: Layer.Layer<ServerSecretStore.ServerSecretStore> = layerSeededSecretStore,
) =>
  Effect.provide(
    CliTokenManager.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(HttpClient.HttpClient, httpClient),
          secrets,
          ExternalLauncher.layer.pipe(Layer.provide(NodeServices.layer)),
          NodeServices.layer,
          NodeCrypto.layer,
        ),
      ),
      Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnv({ env: TEST_ENV }))),
    ),
  );

it.effect(
  "persists rotated credentials under the lock despite shutdown, while queued callers can cancel",
  () =>
    Effect.gen(function* () {
      const requestStarted = yield* Deferred.make<void>();
      const releaseRequest = yield* Deferred.make<void>();
      const persistStarted = yield* Deferred.make<void>();
      const releasePersist = yield* Deferred.make<void>();
      let reads = 0;
      let tokenExchangeRequests = 0;
      const httpClient = HttpClient.make((request) =>
        Effect.gen(function* () {
          if (request.url.includes("/auth/v1/token?grant_type=refresh_token")) {
            tokenExchangeRequests++;
            if (tokenExchangeRequests > 1) {
              return yield* Effect.die("unexpected second token request");
            }
          }
          yield* Deferred.succeed(requestStarted, undefined);
          yield* Deferred.await(releaseRequest);
          return HttpClientResponse.fromWeb(
            request,
            Response.json({
              access_token: "rotated-access",
              refresh_token: "rotated-refresh",
              expires_in: 3600,
              token_type: "bearer",
            }),
          );
        }),
      );
      const secrets = Layer.effect(
        ServerSecretStore.ServerSecretStore,
        Effect.gen(function* () {
          const real = yield* ServerSecretStore.ServerSecretStore;
          return ServerSecretStore.ServerSecretStore.of({
            ...real,
            get: (name) =>
              Effect.sync(() => {
                reads++;
              }).pipe(Effect.andThen(real.get(name))),
            set: (name, value) =>
              Effect.gen(function* () {
                yield* Deferred.succeed(persistStarted, undefined);
                yield* Deferred.await(releasePersist);
                yield* real.set(name, value);
              }),
          });
        }),
      ).pipe(Layer.provide(layerSeededSecretStore));

      yield* Effect.gen(function* () {
        const manager = yield* CliTokenManager.CloudCliTokenManager;
        const refresh = yield* manager.getExisting.pipe(Effect.forkChild);
        assert.isTrue(
          yield* Effect.raceFirst(
            Deferred.await(requestStarted).pipe(Effect.as(true)),
            Fiber.await(refresh).pipe(Effect.as(false)),
          ),
          "refresh failed before reaching the endpoint",
        );
        const waiter = yield* manager.getExisting.pipe(
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Fiber.interrupt(waiter);
        assert.equal(reads, 1, "queued caller must not read credentials during refresh");
        const interruption = yield* Fiber.interrupt(refresh).pipe(
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Deferred.succeed(releaseRequest, undefined);
        const reachedPersist = yield* Effect.raceFirst(
          Deferred.await(persistStarted).pipe(Effect.as(true)),
          Fiber.await(refresh).pipe(Effect.as(false)),
        );
        assert.isTrue(reachedPersist, "shutdown discarded the rotated credential");
        const reader = yield* manager.getExisting.pipe(
          Effect.forkChild({ startImmediately: true }),
        );
        assert.equal(reads, 1, "credential lock must cover persistence");
        yield* Deferred.succeed(releasePersist, undefined);
        yield* Fiber.join(interruption);
        const token = Option.getOrThrow(yield* Fiber.join(reader));
        assert.equal(token.refreshToken, "rotated-refresh");
        assert.equal(token.accessToken, "rotated-access");
        assert.equal(tokenExchangeRequests, 1);
        assert.equal(reads, 2);
      }).pipe(
        Effect.ensuring(Deferred.succeed(releaseRequest, undefined)),
        Effect.ensuring(Deferred.succeed(releasePersist, undefined)),
        provideRefreshManager(httpClient, secrets),
      );
    }),
);

it.effect.each([
  { status: 400, code: "invalid_grant", requiresLogin: true, diagnostic: true },
  { status: 403, code: "private-provider-secret", requiresLogin: true, diagnostic: false },
  { status: 429, code: "invalid_grant", requiresLogin: false, diagnostic: false },
])(
  "refresh HTTP $status exposes only a safe login diagnostic",
  ({ status, code, requiresLogin, diagnostic }) =>
    Effect.gen(function* () {
      const manager = yield* CliTokenManager.CloudCliTokenManager;
      const error = yield* manager.getExisting.pipe(Effect.flip);
      assert.instanceOf(error, CliTokenManager.CloudCliCredentialRefreshError);
      assert.equal(error.requiresLogin, requiresLogin);
      assert.equal(error.message.includes("t3 connect login"), requiresLogin);
      assert.equal(error.message.includes("OAuth error: invalid_grant"), diagnostic);
      assert.notInclude(error.message, "private");
      assert.equal(error.message.includes("OAuth error:"), diagnostic);
      assert.isTrue(yield* manager.hasCredential);
    }).pipe(
      provideRefreshManager(
        HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json(
                {
                  error: code,
                  error_description: "private-description",
                  refresh_token: "private-refresh-token",
                },
                { status },
              ),
            ),
          ),
        ),
      ),
    ),
);

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))(
  "CliTokenManager.pastedCallbackLogin",
  (it) => {
    it.effect("redeems a pasted return address only when it carries this attempt's state", () =>
      Effect.gen(function* () {
        const prompts: Array<string> = [];
        const requests: Array<{ url: string; apikey: string | undefined; body: unknown }> = [];
        const lines: Array<string> = [];
        const terminal = {
          readLine: Effect.sync(() => lines.shift() ?? ""),
        } as unknown as Terminal.Terminal;
        const httpClient = HttpClient.make((request) =>
          Effect.sync(() => {
            const body =
              request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
            requests.push({
              url: request.url,
              apikey: request.headers.apikey,
              body: JSON.parse(body),
            });
            return HttpClientResponse.fromWeb(
              request,
              Response.json({
                access_token: "access-token-1",
                refresh_token: "refresh-token-1",
                expires_in: 3600,
                token_type: "bearer",
                user: { email: "theo@example.test" },
              }),
            );
          }),
        );

        const { token, identity } = yield* CliTokenManager.pastedCallbackLogin((url) =>
          Effect.sync(() => {
            prompts.push(url);
            const redirectTo = new URL(new URL(url).searchParams.get("redirect_to")!);
            const state = redirectTo.searchParams.get("state")!;
            lines.push(
              "http://127.0.0.1:34338/callback?state=forged&code=attacker",
              `http://127.0.0.1:34338/callback?state=${state}&code=pkce-code-1`,
            );
          }),
        ).pipe(
          Effect.provideService(Terminal.Terminal, terminal),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          provideTestEnv,
        );

        const authorize = new URL(prompts[0]!);
        assert.equal(
          authorize.origin + authorize.pathname,
          "https://project.supabase.test/auth/v1/authorize",
        );
        assert.equal(authorize.searchParams.get("provider"), "google");
        assert.equal(authorize.searchParams.get("code_challenge_method"), "s256");
        assert.lengthOf(requests, 1);
        assert.equal(
          requests[0]!.url,
          "https://project.supabase.test/auth/v1/token?grant_type=pkce",
        );
        assert.equal(requests[0]!.apikey, "sb_publishable_test");
        assert.include(requests[0]!.body as object, { auth_code: "pkce-code-1" });
        assert.equal(token.accessToken, "access-token-1");
        assert.equal(token.refreshToken, "refresh-token-1");
        assert.equal(identity, "theo@example.test");
      }),
    );
  },
);
