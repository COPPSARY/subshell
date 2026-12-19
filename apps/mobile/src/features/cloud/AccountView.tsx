import { T, useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { useCloudAuth } from "./CloudAuthProvider";
import { T3ConnectProfilePage } from "./T3ConnectProfilePage";

/** Sign-in or the profile. Signing in or out finishes its job, so it closes. */
export function AccountView(props: { readonly onClose: () => void }) {
  const { isLoaded, isSignedIn, user, signIn, signOut } = useCloudAuth();
  const gt = useGT();
  // Fixed once the session loads, so signing out closes the profile instead of flashing the
  // sign-in screen, and signing in closes before onboarding presents its own sheet.
  const [shownSignedIn, setShownSignedIn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (isLoaded && shownSignedIn === null) setShownSignedIn(isSignedIn === true);
  const { onClose } = props;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the session also changes from the browser return and token expiry, outside this view
  useEffect(() => {
    if (shownSignedIn !== null && isLoaded && (isSignedIn === true) !== shownSignedIn) onClose();
  }, [isLoaded, isSignedIn, onClose, shownSignedIn]);

  const run = (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    action()
      .catch((cause: unknown) =>
        setError(cause instanceof Error && cause.message ? cause.message : gt`Could not sign in`),
      )
      .finally(() => setBusy(false));
  };

  if (shownSignedIn === null) {
    return <View collapsable={false} className="flex-1 bg-sheet" />;
  }

  if (!shownSignedIn) {
    return (
      <View collapsable={false} className="flex-1 justify-center gap-4 bg-sheet px-6">
        <Text className="text-2xl font-semibold text-clerk-foreground">
          <T>Sign in to SubShell Connect</T>
        </Text>
        <Text className="text-base text-clerk-foreground-muted">
          <T>Reach your machines from this device, wherever you are.</T>
        </Text>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => run(signIn)}
          className="mt-2 h-12 flex-row items-center justify-center gap-2 rounded-xl bg-clerk-foreground active:opacity-70"
        >
          {busy ? <AppActivityIndicator /> : null}
          <Text className="text-base font-semibold text-sheet">
            <T>Sign in with Google</T>
          </Text>
        </Pressable>
        {error ? <Text className="text-sm text-red-500">{error}</Text> : null}
      </View>
    );
  }

  return (
    <View collapsable={false} className="flex-1 overflow-hidden bg-sheet">
      <View className="flex-row items-center gap-3 border-b border-clerk-border px-6 py-4">
        <Text className="min-w-0 flex-1 text-base text-clerk-foreground" numberOfLines={1}>
          {user?.email ?? user?.name ?? gt`Signed in`}
        </Text>
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => run(signOut)}>
          <Text className="text-base font-semibold text-clerk-foreground">
            <T>Sign out</T>
          </Text>
        </Pressable>
      </View>
      {error ? <Text className="px-6 pt-3 text-sm text-red-500">{error}</Text> : null}
      <View className="flex-1">
        <T3ConnectProfilePage />
      </View>
    </View>
  );
}
