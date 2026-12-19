import { AuthClient, type Session } from "@supabase/auth-js";

import { cloudAuthReturnUrl } from "./cloudAuthCallback";

export interface CloudAuthUser {
  readonly id: string;
  readonly email: string | null;
  readonly name: string | null;
  readonly avatarUrl: string | null;
}

export interface CloudAuthSnapshot {
  readonly isLoaded: boolean;
  readonly isSignedIn: boolean;
  readonly userId: string | null;
  readonly user: CloudAuthUser | null;
}

type AccountListener = (resources: {
  readonly client: { readonly id: string };
  readonly user: { readonly id: string } | null | undefined;
}) => void;

export interface CloudAuth {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => CloudAuthSnapshot;
  /** Supabase access token for the relay; refreshes it first when it is about to expire. */
  readonly getToken: () => Promise<string | null>;
  readonly signIn: (options?: { readonly returnTo?: string }) => Promise<void>;
  readonly signOut: () => Promise<void>;
  /** Account-change feed for the managed relay account service. */
  readonly addListener: (listener: AccountListener) => () => void;
}

export const SIGNED_OUT_SNAPSHOT: CloudAuthSnapshot = {
  isLoaded: false,
  isSignedIn: false,
  userId: null,
  user: null,
};

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function snapshotFromSession(session: Session | null): CloudAuthSnapshot {
  if (!session) return { isLoaded: true, isSignedIn: false, userId: null, user: null };
  const metadata = session.user.user_metadata;
  return {
    isLoaded: true,
    isSignedIn: true,
    userId: session.user.id,
    user: {
      id: session.user.id,
      email: readString(session.user.email),
      name: readString(metadata.full_name) ?? readString(metadata.name),
      avatarUrl: readString(metadata.avatar_url) ?? readString(metadata.picture),
    },
  };
}

/**
 * Desktop renders from a custom scheme that Google refuses to sign in inside, so sign-in opens
 * the system browser and returns on the app-scheme deep link, which the desktop main process
 * loads back into the window for auth-js to finish the PKCE exchange.
 */
function desktopReturnUrl(): string {
  return cloudAuthReturnUrl(`${window.location.protocol}//${window.location.host}/`);
}

export function createCloudAuth(input: {
  readonly url: string;
  readonly publishableKey: string;
  /** From `takeCloudAuthCallbackCode`, taken before the router could rewrite the URL. */
  readonly callbackCode: string | null;
}): CloudAuth {
  const client = new AuthClient({
    url: `${input.url.replace(/\/+$/u, "")}/auth/v1`,
    headers: { apikey: input.publishableKey },
    storageKey: "subshell-connect-auth",
    flowType: "pkce",
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  });

  let snapshot = SIGNED_OUT_SNAPSHOT;
  const listeners = new Set<() => void>();
  const accountListeners = new Set<AccountListener>();

  const emitAccount = (listener: AccountListener) =>
    listener({
      client: { id: "supabase" },
      user: snapshot.isLoaded ? (snapshot.userId ? { id: snapshot.userId } : null) : undefined,
    });

  client.onAuthStateChange((event, session) => {
    // Token refreshes keep the same user; only identity changes reach React and the relay.
    const next = snapshotFromSession(session);
    if (
      event === "TOKEN_REFRESHED" &&
      snapshot.isLoaded &&
      snapshot.userId === next.userId &&
      snapshot.user?.email === next.user?.email
    ) {
      return;
    }
    snapshot = next;
    for (const listener of listeners) listener();
    for (const listener of accountListeners) emitAccount(listener);
  });

  if (input.callbackCode) {
    void client.exchangeCodeForSession(input.callbackCode).then(({ error }) => {
      if (error) console.warn("SubShell Connect sign-in could not finish", error.message);
    });
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    getToken: async () => {
      const { data } = await client.getSession();
      return data.session?.access_token ?? null;
    },
    signIn: async (options) => {
      const desktop = window.desktopBridge;
      const { data, error } = await client.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: desktop
            ? desktopReturnUrl()
            : cloudAuthReturnUrl(options?.returnTo ?? window.location.href),
          skipBrowserRedirect: Boolean(desktop),
          queryParams: { prompt: "select_account" },
        },
      });
      if (error) throw error;
      if (desktop && data.url) await desktop.openExternal(data.url);
    },
    signOut: async () => {
      const { error } = await client.signOut({ scope: "local" });
      if (error) throw error;
    },
    addListener: (listener) => {
      accountListeners.add(listener);
      emitAccount(listener);
      return () => accountListeners.delete(listener);
    },
  };
}
