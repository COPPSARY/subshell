import { assert, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";

import { makeCloudCliOAuthConfig } from "./publicConfig.ts";

const provideEnv = (env: Readonly<Record<string, string>>) =>
  Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })));

it.effect("derives Supabase Auth endpoints from statically injected public config", () =>
  Effect.gen(function* () {
    const config = yield* makeCloudCliOAuthConfig({
      supabaseUrlFallback: "https://project.supabase.co/",
      supabasePublishableKeyFallback: "sb_publishable_embedded",
    }).pipe(provideEnv({}));

    assert.deepEqual(config, {
      authUrl: "https://project.supabase.co/auth/v1",
      publishableKey: "sb_publishable_embedded",
      loopbackPort: 34338,
      redirectUri: "http://127.0.0.1:34338/callback",
    });
  }),
);
