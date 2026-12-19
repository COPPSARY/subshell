import type { EnvironmentId, ProjectId } from "@t3tools/contracts";

export interface BoardSearch {
  readonly environmentId?: EnvironmentId;
  readonly projectId?: ProjectId;
  /** Focus the idea field on open, for quick capture from the command palette. */
  readonly capture?: boolean;
  /** A team's shared board instead of this machine's. */
  readonly team?: string;
}

export function boardSearchFromUrl(search: Record<string, unknown>): BoardSearch {
  return {
    ...(typeof search.environmentId === "string"
      ? { environmentId: search.environmentId as EnvironmentId }
      : {}),
    ...(typeof search.projectId === "string" ? { projectId: search.projectId as ProjectId } : {}),
    ...(search.capture === true || search.capture === "true" ? { capture: true } : {}),
    ...(typeof search.team === "string" ? { team: search.team } : {}),
  };
}

/** The card a drop at `pointerY` lands before, or `null` for the end of the column. */
export function insertBeforeId<Id extends string>(
  cards: ReadonlyArray<{ readonly id: Id; readonly midY: number }>,
  pointerY: number,
): Id | null {
  return cards.find((card) => pointerY < card.midY)?.id ?? null;
}

/** A position that sorts before `beforeId` in a column, or after its last card. */
export function positionBefore(
  others: ReadonlyArray<{ readonly id: string; readonly position: number }>,
  beforeId: string | null,
): number {
  const sorted = others.toSorted((a, b) => a.position - b.position);
  const index = beforeId === null ? -1 : sorted.findIndex((card) => card.id === beforeId);
  if (index === -1) return (sorted.at(-1)?.position ?? 0) + 1;
  const after = sorted[index]!.position;
  const before = index === 0 ? after - 1 : sorted[index - 1]!.position;
  return (before + after) / 2;
}

/**
 * A local card names its id so the agent can move it; a team card lives in Supabase, out of the
 * agent's reach, so it only carries the work.
 */
export function boardPromptForCard(card: {
  readonly title: string;
  readonly body: string;
  readonly issue: { readonly displayKey: string; readonly url: string } | null;
  readonly localCardId?: string;
}): string {
  const body = card.body.trim();
  return [
    card.title,
    ...(body === "" ? [] : ["", body]),
    ...(card.issue === null ? [] : ["", `Issue ${card.issue.displayKey}: ${card.issue.url}`]),
    ...(card.localCardId === undefined
      ? []
      : [
          "",
          `(Board card ${card.localCardId}. Move it to review with t3_board_update_card when the work is ready.)`,
        ]),
  ].join("\n");
}
