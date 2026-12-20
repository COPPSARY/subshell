import { createFileRoute } from "@tanstack/react-router";

import { TeamPage } from "../components/team/TeamPage";

export const Route = createFileRoute("/_chat/team")({
  validateSearch: (search: Record<string, unknown>): { team?: string } =>
    typeof search.team === "string" ? { team: search.team } : {},
  component: TeamPage,
});
