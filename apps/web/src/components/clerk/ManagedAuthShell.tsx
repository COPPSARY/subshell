import type { ReactNode } from "react";

import { createCloudAuth } from "../../cloud/cloudAuth";
import { ManagedRelayAuthProvider } from "../../cloud/managedAuth";

/** Lazy-loaded so cloudless local mode never downloads the Supabase auth client. */
export default function ManagedAuthShell({
  auth,
  children,
}: {
  readonly auth: ReturnType<typeof createCloudAuth>;
  readonly children: ReactNode;
}) {
  return <ManagedRelayAuthProvider auth={auth}>{children}</ManagedRelayAuthProvider>;
}

export { createCloudAuth };
