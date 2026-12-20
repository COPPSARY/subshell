import type { BoardColumn } from "@t3tools/contracts";

import type { TeamAgentStatus, TeamCard, TeamMember } from "~/team/teamClient";

export type PresenceStatus = TeamAgentStatus | "claimed" | "idle";

export interface MemberPresence {
  readonly member: TeamMember;
  readonly status: PresenceStatus;
  /** The card that status is about, or null when the member has nothing claimed. */
  readonly card: TeamCard | null;
}

// What a teammate most needs to know first: someone blocked on a person, then live work.
const STATUS_RANK: Record<PresenceStatus, number> = {
  waiting: 0,
  working: 1,
  failed: 2,
  claimed: 3,
  done: 4,
  idle: 5,
};

/** What each member is doing now, judged by the cards they claimed that are not done. */
export function memberPresence(
  members: ReadonlyArray<TeamMember>,
  cards: ReadonlyArray<TeamCard>,
): ReadonlyArray<MemberPresence> {
  return members.map((member) => {
    let best: MemberPresence = { member, status: "idle", card: null };
    for (const card of cards) {
      if (card.claimed_by !== member.user_id || card.board_column === "done") continue;
      const status: PresenceStatus = card.agent_status ?? "claimed";
      if (STATUS_RANK[status] < STATUS_RANK[best.status]) best = { member, status, card };
    }
    return best;
  });
}

export interface TeamStats {
  readonly working: number;
  readonly waiting: number;
  readonly finishedThisWeek: number;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function teamStats(cards: ReadonlyArray<TeamCard>, nowMs: number): TeamStats {
  let working = 0;
  let waiting = 0;
  let finishedThisWeek = 0;
  for (const card of cards) {
    if (card.board_column === "done") {
      if (nowMs - Date.parse(card.updated_at) <= WEEK_MS) finishedThisWeek++;
      continue;
    }
    if (card.agent_status === "working") working++;
    if (card.agent_status === "waiting") waiting++;
  }
  return { working, waiting, finishedThisWeek };
}

export interface BoardSummary {
  readonly repoKey: string;
  readonly total: number;
  readonly counts: Readonly<Record<BoardColumn, number>>;
}

/** One row per repository the team has a board for, busiest first. */
export function boardSummaries(cards: ReadonlyArray<TeamCard>): ReadonlyArray<BoardSummary> {
  const byRepo = new Map<string, Record<BoardColumn, number>>();
  for (const card of cards) {
    const counts =
      byRepo.get(card.repo_key) ??
      byRepo
        .set(card.repo_key, { ideas: 0, todo: 0, in_progress: 0, review: 0, done: 0 })
        .get(card.repo_key)!;
    counts[card.board_column]++;
  }
  return [...byRepo]
    .map(([repoKey, counts]) => ({
      repoKey,
      counts,
      total: Object.values(counts).reduce((sum, count) => sum + count, 0),
    }))
    .toSorted((a, b) => b.counts.in_progress - a.counts.in_progress || b.total - a.total);
}

export function memberName(member: TeamMember) {
  return member.display_name ?? member.email ?? member.user_id;
}
