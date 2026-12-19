import { normalizeSecureRelayUrl } from "@t3tools/shared/relayUrl";

declare const __T3CODE_BUILD_RELAY_URL__: string | undefined;
declare const __T3CODE_BUILD_SUPABASE_URL__: string | undefined;
declare const __T3CODE_BUILD_SUPABASE_PUBLISHABLE_KEY__: string | undefined;

export function readBuildTimeValue(value: string | undefined): string {
  return typeof value === "undefined" ? "" : value.trim();
}

export const buildTimeRelayUrl =
  typeof __T3CODE_BUILD_RELAY_URL__ === "undefined"
    ? ""
    : (normalizeSecureRelayUrl(__T3CODE_BUILD_RELAY_URL__) ?? "");

export const buildTimeSupabaseUrl = readBuildTimeValue(
  typeof __T3CODE_BUILD_SUPABASE_URL__ === "undefined" ? undefined : __T3CODE_BUILD_SUPABASE_URL__,
);

export const buildTimeSupabasePublishableKey = readBuildTimeValue(
  typeof __T3CODE_BUILD_SUPABASE_PUBLISHABLE_KEY__ === "undefined"
    ? undefined
    : __T3CODE_BUILD_SUPABASE_PUBLISHABLE_KEY__,
);

export const hasCloudPublicConfig = Boolean(
  (normalizeSecureRelayUrl(process.env.T3CODE_RELAY_URL ?? "") ?? buildTimeRelayUrl) &&
  (process.env.T3CODE_SUPABASE_URL?.trim() || buildTimeSupabaseUrl) &&
  (process.env.T3CODE_SUPABASE_PUBLISHABLE_KEY?.trim() || buildTimeSupabasePublishableKey),
);
