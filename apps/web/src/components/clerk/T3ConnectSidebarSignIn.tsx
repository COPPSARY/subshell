import { T, useGT } from "gt-react";
import { useNavigate } from "@tanstack/react-router";
import { LogInIcon, LogOutIcon, ServerIcon, SmartphoneIcon, UsersIcon } from "lucide-react";

import { useCloudAuth } from "../../cloud/CloudAuthProvider";
import { Button } from "../ui/button";
import { hasCloudPublicConfig, hasCloudSignInConfig } from "../../cloud/publicConfig";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { useT3ConnectAccountPage } from "./T3ConnectAccountPages";
import { useT3ConnectAuthPrompt } from "./useT3ConnectAuthPrompt";

export function T3ConnectSidebarSignIn() {
  if (!hasCloudSignInConfig()) return null;

  return <ConfiguredT3ConnectSidebarSignIn />;
}

export function T3ConnectSidebarAvatar() {
  if (!hasCloudSignInConfig()) return null;

  return <ConfiguredT3ConnectSidebarAvatar />;
}

function ConfiguredT3ConnectSidebarAvatar() {
  const gt = useGT();
  const { isLoaded, isSignedIn, user, signOut } = useCloudAuth();
  const accountPage = useT3ConnectAccountPage();
  const navigate = useNavigate();
  const relayConfigured = hasCloudPublicConfig();

  if (!isLoaded || !isSignedIn) return null;
  const initial = (user?.name ?? user?.email ?? "?").slice(0, 1).toUpperCase();

  return (
    <>
      <Menu>
        <MenuTrigger
          className="mb-1"
          aria-label={gt`SubShell Connect account`}
          render={<Button variant="ghost" size="icon" />}
        >
          {user?.avatarUrl ? (
            <img
              src={user.avatarUrl}
              alt=""
              referrerPolicy="no-referrer"
              className="size-7 rounded-full"
            />
          ) : (
            <span className="flex size-7 items-center justify-center rounded-full bg-muted font-medium text-xs">
              {initial}
            </span>
          )}
        </MenuTrigger>
        <MenuPopup align="start" side="top">
          <div className="px-2 py-1.5">
            <div className="truncate font-medium text-sm">{user?.name ?? user?.email}</div>
            {user?.name ? (
              <div className="truncate text-muted-foreground text-xs">{user.email}</div>
            ) : null}
          </div>
          <MenuSeparator />
          <MenuItem onClick={() => void navigate({ to: "/team" })}>
            <UsersIcon />
            <T>Teams</T>
          </MenuItem>
          {relayConfigured ? (
            <>
              <MenuItem onClick={() => accountPage.open?.("t3-connect")}>
                <ServerIcon />
                <T>Machines</T>
              </MenuItem>
              <MenuItem onClick={() => accountPage.open?.("mobile-clients")}>
                <SmartphoneIcon />
                <T>Mobile clients</T>
              </MenuItem>
            </>
          ) : null}
          <MenuSeparator />
          <MenuItem onClick={() => void signOut()}>
            <LogOutIcon />
            <T>Sign out</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
      {accountPage.portals}
    </>
  );
}

function ConfiguredT3ConnectSidebarSignIn() {
  const { isLoaded, isSignedIn } = useCloudAuth();
  const { openAuthPrompt } = useT3ConnectAuthPrompt();

  if (!isLoaded || isSignedIn) return null;

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton onClick={openAuthPrompt}>
          <LogInIcon />
          <span>
            <T>Sign in to SubShell Connect</T>
          </span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
