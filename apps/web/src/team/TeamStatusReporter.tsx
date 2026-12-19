import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { msg } from "gt-react";
import { useEffect } from "react";

import { resolveThreadStatusPill } from "~/components/Sidebar.logic";
import { useQuietThreadShell } from "~/state/entities";

import type { TeamAgentStatus, TeamCard, TeamClient } from "./teamClient";
import { teamActions, useMyClaimedCards, useTeamSession } from "./teamState";

/** What teammates see of a thread's state: coarse on purpose, and never its content. */
const PILL_TO_AGENT_STATUS = new Map<string, TeamAgentStatus>([
  [msg("Working"), "working"],
  [msg("Connecting"), "working"],
  [msg("Pending Approval"), "waiting"],
  [msg("Awaiting Input"), "waiting"],
  [msg("Needs you"), "waiting"],
  [msg("Plan Ready"), "waiting"],
  [msg("Guest Request"), "waiting"],
  [msg("Waiting"), "waiting"],
  [msg("Failed"), "failed"],
  [msg("Completed"), "done"],
]);

/** Reports how my agents are doing on the team cards I took, whichever page is open. */
export function TeamStatusReporter() {
  const session = useTeamSession();
  const cards = useMyClaimedCards(session);
  if (!session) return null;
  return cards.map((card) => <CardReporter key={card.id} api={session.api} card={card} />);
}

function CardReporter({ api, card }: { readonly api: TeamClient; readonly card: TeamCard }) {
  const [environmentId, threadId] = (card.claimed_thread ?? "").split("/", 2);
  const thread = useQuietThreadShell(
    environmentId && threadId
      ? scopeThreadRef(environmentId as EnvironmentId, threadId as ThreadId)
      : null,
  );
  const pill = thread ? resolveThreadStatusPill({ thread }) : null;
  const reported = pill ? (PILL_TO_AGENT_STATUS.get(pill.label) ?? null) : null;
  const cardId = card.id;
  const current = card.agent_status;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors this machine's thread state to the team's board in Supabase.
  useEffect(() => {
    if (reported === null || reported === current) return;
    void teamActions.updateCard(api, cardId, { agent_status: reported }).catch(() => {});
  }, [api, cardId, current, reported]);

  return null;
}
