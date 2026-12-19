import { T, useGT } from "gt-react";
import { LogOutIcon, ServerIcon, SmartphoneIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useCloudAuth } from "../../cloud/CloudAuthProvider";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { MobileClientsUserProfilePage } from "./MobileClientsUserProfilePage";
import { T3ConnectUserProfilePage } from "./T3ConnectUserProfilePage";

export type T3ConnectAccountPageUrl = "t3-connect" | "mobile-clients";

function AccountDialog(props: {
  readonly page: T3ConnectAccountPageUrl;
  readonly onPageChange: (page: T3ConnectAccountPageUrl) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { user, signOut } = useCloudAuth();
  const pages: ReadonlyArray<{
    readonly url: T3ConnectAccountPageUrl;
    readonly label: string;
    readonly icon: ReactNode;
  }> = [
    { url: "t3-connect", label: gt`Machines`, icon: <ServerIcon className="size-4" /> },
    {
      url: "mobile-clients",
      label: gt`Mobile clients`,
      icon: <SmartphoneIcon className="size-4" />,
    },
  ];
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            <T>SubShell Connect account</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4 sm:flex-row">
            <nav className="flex shrink-0 flex-row gap-1 sm:w-44 sm:flex-col">
              {pages.map((page) => (
                <button
                  key={page.url}
                  type="button"
                  className={cn(
                    "flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm",
                    page.url === props.page
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:bg-accent/60",
                  )}
                  onClick={() => props.onPageChange(page.url)}
                >
                  {page.icon}
                  {page.label}
                </button>
              ))}
              <div className="mt-auto hidden flex-col gap-2 border-t pt-3 sm:flex">
                <span className="truncate text-muted-foreground text-xs">{user?.email}</span>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    props.onClose();
                    void signOut();
                  }}
                >
                  <LogOutIcon className="size-3.5" />
                  <T>Sign out</T>
                </Button>
              </div>
            </nav>
            <div className="min-w-0 flex-1">
              {props.page === "t3-connect" ? (
                <T3ConnectUserProfilePage />
              ) : (
                <MobileClientsUserProfilePage />
              )}
            </div>
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

/** Returns an opener and the dialog element; render `portals` wherever the hook is used. */
export function useT3ConnectAccountPage(): {
  readonly open: ((page?: T3ConnectAccountPageUrl) => void) | null;
  readonly portals: ReactNode;
} {
  const { isSignedIn } = useCloudAuth();
  const [page, setPage] = useState<T3ConnectAccountPageUrl | null>(null);
  return {
    open: isSignedIn ? (next = "t3-connect") => setPage(next) : null,
    portals:
      page && isSignedIn ? (
        <AccountDialog page={page} onPageChange={setPage} onClose={() => setPage(null)} />
      ) : null,
  };
}
