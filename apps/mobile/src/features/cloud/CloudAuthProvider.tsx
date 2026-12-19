import { useSyncExternalStore, type ReactNode } from "react";

import { type CloudAuthUser, createCloudAuth, SIGNED_OUT_SNAPSHOT } from "./cloudAuth";
import { cloudAccountService, deactivateCloudRelayAccount } from "./cloudAccountService";
import { resolveCloudPublicConfig } from "./publicConfig";

const cloudConfig = resolveCloudPublicConfig();
// Build-time constant: null when this build has no cloud config.
const cloudAuth =
  cloudConfig.relay.url && cloudConfig.supabase.url && cloudConfig.supabase.publishableKey
    ? createCloudAuth({
        url: cloudConfig.supabase.url,
        publishableKey: cloudConfig.supabase.publishableKey,
      })
    : null;

if (cloudAuth) {
  cloudAccountService.attach(cloudAuth);
} else {
  // Without cloud config no account can ever activate, so drop anything a
  // previous build with cloud enabled left registered.
  deactivateCloudRelayAccount();
}

/** Kept so the app tree reads the same with or without cloud config. */
export function CloudAuthProvider(props: { readonly children: ReactNode }) {
  return props.children;
}

const noopSubscribe = () => () => {};
const signedOutSnapshot = () => SIGNED_OUT_SNAPSHOT;
const resolveNull = async () => null;
const resolveFalse = async () => false;
const unavailable = async () => {};

export interface UseCloudAuthResult {
  readonly isLoaded: boolean;
  /** Undefined until the stored session has been read. */
  readonly isSignedIn: boolean | undefined;
  readonly userId: string | null;
  readonly user: CloudAuthUser | null;
  readonly getToken: () => Promise<string | null>;
  readonly signIn: () => Promise<boolean>;
  readonly signOut: () => Promise<void>;
}

/** Safe in builds without SubShell Connect: they read as never signed in. */
export function useCloudAuth(): UseCloudAuthResult {
  const snapshot = useSyncExternalStore(
    cloudAuth?.subscribe ?? noopSubscribe,
    cloudAuth?.getSnapshot ?? signedOutSnapshot,
  );
  return {
    isLoaded: snapshot.isLoaded,
    isSignedIn: snapshot.isLoaded ? snapshot.isSignedIn : undefined,
    userId: snapshot.userId,
    user: snapshot.user,
    getToken: cloudAuth?.getToken ?? resolveNull,
    signIn: cloudAuth?.signIn ?? resolveFalse,
    signOut: cloudAuth?.signOut ?? unavailable,
  };
}
