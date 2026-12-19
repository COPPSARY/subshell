import { normalizeSecureRelayUrl } from "@t3tools/shared/relayUrl";

import { isHostedStaticApp } from "../hostedPairing";

export interface CloudPublicConfig {
  readonly supabaseUrl: string | null;
  readonly supabasePublishableKey: string | null;
  readonly relayUrl: string | null;
  readonly relayTracing: {
    readonly tracesUrl: string | null;
    readonly tracesDataset: string | null;
    readonly tracesToken: string | null;
  };
}

export function trimNonEmpty(value: string | undefined): string | null {
  return value?.trim() || null;
}

function normalizeSecureUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function resolveConnectConfig() {
  const supabaseUrl = normalizeSecureUrl(import.meta.env.VITE_SUPABASE_URL ?? "");
  const supabasePublishableKey = trimNonEmpty(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY);
  const relayUrl = trimNonEmpty(import.meta.env.VITE_T3CODE_RELAY_URL);

  // Keep each deployment's Supabase project and relay together, even with a partial override.
  if (!supabaseUrl && !supabasePublishableKey && !relayUrl && typeof window !== "undefined") {
    const bundled = window.desktopBridge?.connectConfig;
    if (bundled) return bundled;
  }
  return { supabaseUrl, supabasePublishableKey, relayUrl };
}

export function resolveCloudPublicConfig(): CloudPublicConfig {
  const { supabaseUrl, supabasePublishableKey, relayUrl } = resolveConnectConfig();
  return {
    supabaseUrl,
    supabasePublishableKey,
    relayUrl: normalizeSecureRelayUrl(relayUrl ?? ""),
    relayTracing: {
      tracesUrl: normalizeSecureUrl(
        (import.meta.env.VITE_RELAY_OTLP_TRACES_URL as string | undefined) ?? "",
      ),
      tracesDataset: trimNonEmpty(
        import.meta.env.VITE_RELAY_OTLP_TRACES_DATASET as string | undefined,
      ),
      tracesToken: trimNonEmpty(import.meta.env.VITE_RELAY_OTLP_TRACES_TOKEN as string | undefined),
    },
  };
}

let desktopRelayTelemetry: boolean | null = null;
let serverRelayTelemetry: boolean | null = null;

export function setServerRelayTelemetry(allowed: boolean | null): void {
  serverRelayTelemetry = allowed;
}

export function relayTelemetryEnabled(): boolean | null {
  if (typeof window === "undefined") return true;
  if (window.desktopBridge) {
    desktopRelayTelemetry ??= window.desktopBridge.getRelayTelemetryEnabled();
    return desktopRelayTelemetry;
  }
  return serverRelayTelemetry ?? (isHostedStaticApp() ? true : null);
}

export function resolveRelayTracingConfig() {
  // The relay exporter is created during module initialization, so this must be synchronous.
  if (relayTelemetryEnabled() === false) {
    return null;
  }
  const { relayTracing } = resolveCloudPublicConfig();
  return relayTracing.tracesUrl && relayTracing.tracesDataset && relayTracing.tracesToken
    ? {
        tracesUrl: relayTracing.tracesUrl,
        tracesDataset: relayTracing.tracesDataset,
        tracesToken: relayTracing.tracesToken,
      }
    : null;
}

/** Sign-in and Teams need only Supabase; remote access also needs the relay. */
export function hasCloudSignInConfig(config = resolveCloudPublicConfig()): boolean {
  return Boolean(config.supabaseUrl && config.supabasePublishableKey);
}

export function hasCloudPublicConfig(config = resolveCloudPublicConfig()): boolean {
  return Boolean(config.supabaseUrl && config.supabasePublishableKey && config.relayUrl);
}
