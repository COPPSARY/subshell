# SubShell Connect setup

Deployment and client configuration for SubShell Connect. See [SubShell Connect](../internals/06_t3-connect.md) for trust boundaries and [infra/relay/README.md](../../infra/relay/README.md#deployment) for relay provisioning.

Identity is Supabase Auth (Google sign-in). The relay's database is the same Supabase project's Postgres. Nothing calls T3's hosted services.

## Public application configuration

SubShell Connect is off in a fresh clone. Set these public values in `.env` / `.env.local` (process env > `.env.local` > `.env`):

```dotenv
T3CODE_SUPABASE_URL=https://<project-ref>.supabase.co
T3CODE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
T3CODE_RELAY_URL=https://relay.example.com
```

Clients turn SubShell Connect on only when all three are set. Desktop, the bundled server and mobile builds embed them at build time; web reads `VITE_*` copies, and mobile reads `EXPO_PUBLIC_*` copies when they are set. The Supabase secret key belongs only in the relay's `infra/relay/.env`, never in client config.

## Supabase setup

### Google sign-in

Under **Authentication → Sign In / Providers**, enable Google with your Google OAuth client. In Google Cloud, the client's authorized redirect URI is `https://<project-ref>.supabase.co/auth/v1/callback`.

Under **Authentication → JWT Keys**, use asymmetric signing keys (ECC or RSA). The relay verifies access tokens against the project's JWKS and does not hold the legacy shared JWT secret.

### Redirect URLs

Under **Authentication → URL Configuration**, add every place a sign-in may return to:

| Client                 | Redirect URL                                                                             |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| Desktop (release, dev) | `t3code://app/**`, `t3code-dev://app/**`                                                 |
| CLI (`t3 connect`)     | `http://127.0.0.1:34338/callback**`                                                      |
| Web dev server         | `http://localhost:5733/**`, `http://127.0.0.1:5733/**`                                   |
| Local `t3` web         | `http://localhost:3773/**`, `http://127.0.0.1:3773/**`                                   |
| Mobile (each variant)  | `t3code://auth-callback`, `t3code-dev://auth-callback`, `t3code-preview://auth-callback` |
| Hosted web app (later) | `https://<your app domain>/**`                                                           |

Set **Site URL** to the hosted web app once it exists; until then `http://localhost:5733` is fine. A sign-in that returns anywhere else is refused by Supabase.

### Headless sign-in

`t3 connect` on a machine without a browser prints the Google sign-in URL. Open it on any device; the browser ends on a `127.0.0.1:34338/callback` page that does not load. Paste that page's address back into the terminal. The code in it only works with the PKCE verifier held by that terminal. `t3 connect --for <email>` still asks a signed-in device to approve instead.

### Restricting sign-ups

Turn off **Allow new users to sign up** under Authentication settings to freeze the user list, or delete a user to end their access. Relay tokens they already hold expire within their short lifetime.

### Database

The relay's tables live in the project's `public` schema, which PostgREST exposes. `infra/relay/scripts/supabase-migrate.ts` applies the relay migrations, enables row-level security on every relay table, revokes all access from `anon` and `authenticated`, and grants only the `subshell_relay` login role. Run it after pulling new relay migrations:

```sh
cd infra/relay && node scripts/supabase-migrate.ts
```

It reads `SUBSHELL_DATABASE_URL` (the session pooler on port 5432) and `SUBSHELL_RELAY_DB_PASSWORD` from `infra/relay/.env.local` or `.env`. The Worker reaches Postgres through Cloudflare Hyperdrive as `subshell_relay`.

## Android FCM push setup

The relay sends Android push notifications directly via FCM HTTP v1 (no Expo Push account required):

1. Register each Android package (`com.t3tools.t3code.{dev,preview}` / `com.t3tools.t3code`) in Firebase and download `google-services.json`.
2. Pass `T3CODE_ANDROID_GOOGLE_SERVICES_FILE=/abs/path/google-services.json` when prebuilding/building locally or as an EAS file variable (available to fingerprint generation as well).
3. Enable the FCM API and store the Firebase service-account JSON only in the relay's `FCM_SERVICE_ACCOUNT` secret (never in EAS app env or the repo). Set `APNS_ENABLED=false` for an Android-only relay stage.
4. For local smoke/watch verification without deploying a relay, use `vp run push:android:smoke` and `vp run push:android:watch` from `infra/relay`.

## Mobile builds

Mobile builds read `SUBSHELL_EAS_PROJECT_ID`, `SUBSHELL_EXPO_OWNER`, `SUBSHELL_APPLE_TEAM_ID` and `SUBSHELL_HOSTED_APP_HOST` from the repo env. Without them a build has no over-the-air updates and no `https` thread links. Local development builds need none of them.

The `mobile-nitro` client keeps SubShell Connect off until its native sign-in moves to Supabase; it still connects to servers directly.

## Desktop passkeys

Signed macOS builds that need passkeys set `T3CODE_APPLE_TEAM_ID`, `T3CODE_MACOS_PROVISIONING_PROFILE` and `T3CODE_PASSKEY_RP_DOMAINS`, per [Apple signing and notarization](./03_release.md#apple-signing-and-notarization-macos). SubShell Connect sign-in itself does not use passkeys.
