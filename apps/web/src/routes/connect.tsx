import { createFileRoute, redirect } from "@tanstack/react-router";

// SubShell CLI sign-in goes straight to Supabase and back to its loopback port.
export const Route = createFileRoute("/connect")({
  beforeLoad: () => {
    throw redirect({ to: "/", replace: true });
  },
});
