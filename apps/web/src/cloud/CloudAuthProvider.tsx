import { createContext, use, useSyncExternalStore, type ReactNode } from "react";

import { type CloudAuth, type CloudAuthUser, SIGNED_OUT_SNAPSHOT } from "./cloudAuth";

const CloudAuthContext = createContext<CloudAuth | null>(null);

export function CloudAuthProvider({
  auth,
  children,
}: {
  readonly auth: CloudAuth;
  readonly children: ReactNode;
}) {
  return <CloudAuthContext value={auth}>{children}</CloudAuthContext>;
}

const noopSubscribe = () => () => {};
const signedOutSnapshot = () => SIGNED_OUT_SNAPSHOT;

export interface UseCloudAuthResult {
  readonly isLoaded: boolean;
  /** Undefined until the stored session has been read, like the previous Clerk hook. */
  readonly isSignedIn: boolean | undefined;
  readonly userId: string | null;
  readonly user: CloudAuthUser | null;
  readonly getToken: () => Promise<string | null>;
  readonly signIn: (options?: { readonly returnTo?: string }) => Promise<void>;
  readonly signOut: () => Promise<void>;
}

const resolveNull = async () => null;
const unavailable = async () => {};

/** Safe without a provider: builds without SubShell Connect read as never signed in. */
export function useCloudAuth(): UseCloudAuthResult {
  const auth = use(CloudAuthContext);
  const snapshot = useSyncExternalStore(
    auth?.subscribe ?? noopSubscribe,
    auth?.getSnapshot ?? signedOutSnapshot,
  );
  return {
    isLoaded: snapshot.isLoaded,
    isSignedIn: snapshot.isLoaded ? snapshot.isSignedIn : undefined,
    userId: snapshot.userId,
    user: snapshot.user,
    getToken: auth?.getToken ?? resolveNull,
    signIn: auth?.signIn ?? unavailable,
    signOut: auth?.signOut ?? unavailable,
  };
}
