import { AuthClient, type Session } from "@supabase/auth-js";
import Constants from "expo-constants";
import * as ExpoCrypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";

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
  readonly getToken: () => Promise<string | null>;
  /** Resolves false when the person closed the browser without signing in. */
  readonly signIn: () => Promise<boolean>;
  readonly signOut: () => Promise<void>;
  readonly addListener: (listener: AccountListener) => () => void;
}

export const SIGNED_OUT_SNAPSHOT: CloudAuthSnapshot = {
  isLoaded: false,
  isSignedIn: false,
  userId: null,
  user: null,
};

/** Hermes has no Web Crypto; without it auth-js silently downgrades PKCE to `plain`. */
function installPkceCrypto(): void {
  const global = globalThis as { crypto?: object };
  const crypto = (global.crypto ??= {}) as {
    getRandomValues?: unknown;
    subtle?: unknown;
  };
  if (typeof crypto.getRandomValues !== "function") {
    crypto.getRandomValues = ExpoCrypto.getRandomValues;
  }
  if (typeof crypto.subtle === "undefined") {
    crypto.subtle = {
      digest: (_algorithm: unknown, data: BufferSource) =>
        ExpoCrypto.digest(ExpoCrypto.CryptoDigestAlgorithm.SHA256, data),
    };
  }
}

const keychainStorage = {
  getItem: (key: string) => SecureStore.getItemAsync(key),
  setItem: (key: string, value: string) => SecureStore.setItemAsync(key, value),
  removeItem: (key: string) => SecureStore.deleteItemAsync(key),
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

/** Must be listed under Supabase Auth → URL Configuration → Redirect URLs. */
export function cloudAuthRedirectUrl(): string {
  const scheme = Constants.expoConfig?.scheme;
  return `${typeof scheme === "string" ? scheme : "t3code"}://auth-callback`;
}

export function createCloudAuth(input: {
  readonly url: string;
  readonly publishableKey: string;
}): CloudAuth {
  installPkceCrypto();
  const client = new AuthClient({
    url: `${input.url.replace(/\/+$/u, "")}/auth/v1`,
    headers: { apikey: input.publishableKey },
    storageKey: "subshell-connect-auth",
    storage: keychainStorage,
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
    signIn: async () => {
      const redirectTo = cloudAuthRedirectUrl();
      const { data, error } = await client.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
          skipBrowserRedirect: true,
          queryParams: { prompt: "select_account" },
        },
      });
      if (error) throw error;
      if (!data.url) return false;
      const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
      if (result.type !== "success") return false;
      const returned = new URL(result.url);
      const failure =
        returned.searchParams.get("error_description") ?? returned.searchParams.get("error");
      if (failure) throw new Error(failure);
      const code = returned.searchParams.get("code");
      if (!code) return false;
      const exchange = await client.exchangeCodeForSession(code);
      if (exchange.error) throw exchange.error;
      return true;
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
