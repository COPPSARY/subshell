import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  hasCloudPublicConfig,
  hasCloudSignInConfig,
  resolveCloudPublicConfig,
} from "./publicConfig.ts";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("hasCloudPublicConfig", () => {
  it("uses desktop defaults only when the frontend has no Connect deployment", () => {
    const connectConfig = {
      supabaseUrl: "https://project.supabase.co/",
      supabasePublishableKey: "sb_publishable_desktop",
      relayUrl: "https://relay.example.com",
    };
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("VITE_T3CODE_RELAY_URL", "");
    vi.stubGlobal("window", { desktopBridge: {} });
    expect(hasCloudPublicConfig()).toBe(false);

    vi.stubGlobal("window", { desktopBridge: { connectConfig } });
    expect(resolveCloudPublicConfig()).toMatchObject(connectConfig);
    expect(hasCloudPublicConfig()).toBe(true);

    vi.stubEnv("VITE_T3CODE_RELAY_URL", "https://self-hosted.example.test");
    expect(hasCloudPublicConfig()).toBe(false);
    expect(resolveCloudPublicConfig().supabasePublishableKey).toBeNull();

    vi.stubEnv("VITE_SUPABASE_URL", "https://self-hosted.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_self_hosted");
    expect(resolveCloudPublicConfig()).toMatchObject({
      supabaseUrl: "https://self-hosted.supabase.co/",
      supabasePublishableKey: "sb_publishable_self_hosted",
      relayUrl: "https://self-hosted.example.test",
    });
    expect(hasCloudPublicConfig()).toBe(true);
  });

  it("signs in with a bundled Supabase project before any relay is deployed", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("VITE_T3CODE_RELAY_URL", "");
    vi.stubGlobal("window", {
      desktopBridge: {
        connectConfig: {
          supabaseUrl: "https://project.supabase.co/",
          supabasePublishableKey: "sb_publishable_desktop",
          relayUrl: null,
        },
      },
    });
    expect(hasCloudSignInConfig()).toBe(true);
    expect(hasCloudPublicConfig()).toBe(false);
  });

  it("rejects an insecure relay or Supabase URL", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_example");
    vi.stubEnv("VITE_T3CODE_RELAY_URL", "http://relay.example.test");
    expect(hasCloudPublicConfig()).toBe(false);

    vi.stubEnv("VITE_T3CODE_RELAY_URL", "https://relay.example.test");
    vi.stubEnv("VITE_SUPABASE_URL", "http://project.supabase.co");
    expect(hasCloudPublicConfig()).toBe(false);
  });
});
