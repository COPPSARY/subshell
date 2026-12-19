import "./i18n/initializeI18n";
import React from "react";
import ReactDOM from "react-dom/client";

import "@fontsource-variable/inter";
import "./index.css";

import { trackKeyboardLayout } from "./keyboardLayout";
import { takeCloudAuthCallbackCode } from "./cloud/cloudAuthCallback";
import { hasCloudSignInConfig, resolveCloudPublicConfig } from "./cloud/publicConfig";
import { isElectron } from "./env";
import { startAppServices } from "./appInit";
import { AppRoot } from "./AppRoot";
import { whenLocaleReady } from "./i18n/runtime";
import { chunkLoadState } from "./lib/chunkReloadGuard";

const stopTrackingKeyboardLayout = trackKeyboardLayout();
import.meta.hot?.dispose(stopTrackingKeyboardLayout);

const cloudAuthCallbackCode = takeCloudAuthCallbackCode();
const router = startAppServices();

const cloudConfig = resolveCloudPublicConfig();
const { supabaseUrl, supabasePublishableKey } = cloudConfig;

const app = <AppRoot router={router} />;

// Keeps the Supabase auth client out of local startup when this build has no SubShell Connect.
const managedAuthShellModule =
  hasCloudSignInConfig(cloudConfig) && supabaseUrl && supabasePublishableKey
    ? import("./components/clerk/ManagedAuthShell").then((module) => ({
        Shell: module.default,
        auth: module.createCloudAuth({
          url: supabaseUrl,
          publishableKey: supabasePublishableKey,
          callbackCode: cloudAuthCallbackCode,
        }),
      }))
    : null;

const initialRouteLoad = router.load();
if (isElectron) {
  // Preload the /_chat route chunk while Electron's root auth check waits on the local server.
  const chatRoute = router.routesById["/_chat"];
  const { matchedRoutes } = router.getMatchedRoutes(router.state.location.pathname);
  if (matchedRoutes.includes(chatRoute)) {
    void router.loadRouteChunk(chatRoute)?.catch(() => undefined);
  }
}

export const startup = Promise.all([
  managedAuthShellModule,
  // Chained so settings have usually hydrated; English resolves without a chunk load.
  initialRouteLoad.then(whenLocaleReady),
])
  .then(([ManagedAuthShell]) => {
    // Route chunk failures resolve router.load() and surface later through the error boundary.
    if (chunkLoadState.reloadScheduled) return;
    ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
      <React.StrictMode>
        {ManagedAuthShell ? (
          <ManagedAuthShell.Shell auth={ManagedAuthShell.auth}>{app}</ManagedAuthShell.Shell>
        ) : (
          app
        )}
      </React.StrictMode>,
    );
  })
  .catch((error: unknown) => {
    if (chunkLoadState.reloadScheduled) return;
    throw error;
  });
