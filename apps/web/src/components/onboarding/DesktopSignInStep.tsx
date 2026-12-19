import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { useState, type ReactNode } from "react";

import { useCloudAuth } from "../../cloud/CloudAuthProvider";
import { hasCloudPublicConfig } from "../../cloud/publicConfig";
import { isElectron } from "../../env";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useClientSettings, useClientSettingsHydrationStatus } from "../../hooks/useSettings";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { usePrimaryManagedPolicy } from "../../state/managedPolicy";
import { GoogleIcon } from "../Icons";
import { Button, InlineButton } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { WorkspacePageHeader } from "../WorkspacePageHeader";

const SKIPPED_STORAGE_KEY = "t3code:desktop-welcome-sign-in-skipped:v1";

/**
 * The first step of desktop setup: an optional SubShell Connect sign-in before agent setup. It shows
 * only while a fresh desktop install is signed out of a configured, allowed Connect. In every
 * other case, and after Skip or a sign-in, it renders `children` (agent setup).
 */
export function DesktopSignInStep({
  enabled,
  children,
}: {
  // False for routes that ask for a specific part of setup, such as importing projects.
  readonly enabled: boolean;
  readonly children: ReactNode;
}) {
  const hydrated = useClientSettingsHydrationStatus() === "ready";
  const onboardingDone = useClientSettings((settings) => settings.onboardingCompletedAt) !== null;
  const connectDenied = managedCapabilityDenial(usePrimaryManagedPolicy(), "connect") !== undefined;
  const [skipped, setSkipped] = useLocalStorage(SKIPPED_STORAGE_KEY, false, Schema.Boolean);
  // Skip works even when storage refuses the write; storing it only spares the next launch.
  const [skippedNow, setSkippedNow] = useState(false);
  if (
    !enabled ||
    !isElectron ||
    !hasCloudPublicConfig() ||
    !hydrated ||
    onboardingDone ||
    connectDenied ||
    skipped ||
    skippedNow
  ) {
    return children;
  }
  return (
    <SignedOutGate
      onSkip={() => {
        setSkippedNow(true);
        setSkipped(true);
      }}
    >
      {children}
    </SignedOutGate>
  );
}

function SignedOutGate({
  onSkip,
  children,
}: {
  readonly onSkip: () => void;
  readonly children: ReactNode;
}) {
  const { isLoaded, isSignedIn } = useCloudAuth();
  if (isLoaded && isSignedIn) return children;
  return <SignInPage loading={!isLoaded} onSkip={onSkip} />;
}

function SignInPage({
  loading,
  onSkip,
}: {
  readonly loading: boolean;
  readonly onSkip: () => void;
}) {
  const { signIn } = useCloudAuth();
  const gt = useGT();
  // Sign-in finishes in the system browser and comes back on the app link; backing out sends
  // nothing back, so returning to this window frees the button.
  const [busy, setBusy] = useState(false);

  const signInWithGoogle = () => {
    setBusy(true);
    window.addEventListener("focus", () => setBusy(false), { once: true });
    void signIn().catch(() => {
      setBusy(false);
      toastManager.add({
        type: "error",
        title: gt`Could not sign in`,
        description: gt`Try again, or skip for now.`,
      });
    });
  };

  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, gt`Welcome`)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        {/* The desktop window only moves where CSS opts in, so keep a titlebar strip. */}
        <WorkspacePageHeader electron />
        {/* Short windows tighten spacing so Skip stays in view at the minimum window size. */}
        <div className="flex min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both px-5 pt-3 pb-10 [@media(max-height:30rem)]:pt-1 [@media(max-height:30rem)]:pb-3">
          <div className="m-auto w-full max-w-98">
            <h1 className="text-3xl font-semibold tracking-tight text-foreground">
              <T>Welcome to SubShell</T>
            </h1>
            <p className="mt-2.5 text-sm text-muted-foreground [@media(max-height:30rem)]:mt-1.5">
              <T>Sign in below for the best experience</T>
            </p>
            <div
              className="mt-6 grid gap-2 [@media(max-height:30rem)]:mt-3 [@media(max-height:30rem)]:gap-1.5"
              aria-busy={loading || busy}
            >
              <Button
                variant="outline"
                size="lg"
                disabled={loading || busy}
                onClick={signInWithGoogle}
              >
                <GoogleIcon aria-hidden className="mr-1" />
                <span className="flex-1 text-start">{gt`Sign in with Google`}</span>
              </Button>
            </div>
            <div className="mt-2 flex justify-center text-sm [@media(max-height:30rem)]:mt-0.5">
              <InlineButton tone="muted" onClick={onSkip}>
                {/* Always underlined; the span also gives Skip its 44px target. */}
                <span className="flex min-h-11 items-center px-3 underline decoration-current/50 underline-offset-2 [@media(max-height:30rem)]:min-h-9">
                  {gt`Skip for now`}
                </span>
              </InlineButton>
            </div>
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
