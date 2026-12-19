import type { BoardCard, BoardCardId, EnvironmentId, ProjectId } from "@t3tools/contracts";

export interface BoardSearch {
  readonly environmentId?: EnvironmentId;
  readonly projectId?: ProjectId;
  /** Focus the idea field on open, for quick capture from the command palette. */
  readonly capture?: boolean;
}

export function boardSearchFromUrl(search: Record<string, unknown>): BoardSearch {
  return {
    ...(typeof search.environmentId === "string"
      ? { environmentId: search.environmentId as EnvironmentId }
      : {}),
    ...(typeof search.projectId === "string" ? { projectId: search.projectId as ProjectId } : {}),
    ...(search.capture === true || search.capture === "true" ? { capture: true } : {}),
  };
}

/** The card a drop at `pointerY` lands before, or `null` for the end of the column. */
export function insertBeforeId(
  cards: ReadonlyArray<{ readonly id: BoardCardId; readonly midY: number }>,
  pointerY: number,
): BoardCardId | null {
  return cards.find((card) => pointerY < card.midY)?.id ?? null;
}

/** The agent gets the card's id so it can move the card itself when the work is ready. */
export function boardPromptForCard(
  card: Pick<BoardCard, "id" | "title" | "body" | "issue">,
): string {
  const body = card.body.trim();
  return [
    card.title,
    ...(body === "" ? [] : ["", body]),
    ...(card.issue === null ? [] : ["", `Issue ${card.issue.displayKey}: ${card.issue.url}`]),
    "",
    `(Board card ${card.id}. Move it to review with t3_board_update_card when the work is ready.)`,
  ].join("\n");
}
