/** Marks Supabase sign-in returns so unrelated `?code=` parameters are never consumed. */
export const CLOUD_AUTH_RETURN_PARAM = "subshell_auth";

export function cloudAuthReturnUrl(href: string): string {
  const url = new URL(href);
  url.searchParams.set(CLOUD_AUTH_RETURN_PARAM, "1");
  return url.toString();
}

/**
 * Removes a returning sign-in's parameters before the router reads the URL. Runs synchronously at
 * startup; the auth client loads later and redeems the code with the PKCE verifier it stored.
 */
export function takeCloudAuthCallbackCode(): string | null {
  if (typeof window === "undefined") return null;
  const url = new URL(window.location.href);
  if (url.searchParams.get(CLOUD_AUTH_RETURN_PARAM) !== "1") return null;
  const code = url.searchParams.get("code");
  for (const key of [CLOUD_AUTH_RETURN_PARAM, "code", "error", "error_code", "error_description"]) {
    url.searchParams.delete(key);
  }
  window.history.replaceState(window.history.state, "", url.toString());
  return code;
}
