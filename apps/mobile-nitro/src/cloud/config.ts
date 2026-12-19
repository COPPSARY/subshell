// SubShell Connect in this client is off until its native sign-in moves from Clerk to Supabase.
// It must never reach T3's hosted relay or Clerk instance, so there are no T3 defaults here.
export const CLOUD_ENABLED = false;
export const CLERK_PUBLISHABLE_KEY = "";
export const CLERK_RELAY_JWT_TEMPLATE = "";
// Parsed with `new URL` at startup; `.invalid` never resolves.
export const RELAY_URL = "https://relay.subshell.invalid";
