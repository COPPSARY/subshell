import type { BoardRole } from "@t3tools/contracts";

const ROLE_PROMPTS: Record<BoardRole, string> = {
  planner:
    "Your role: planner. Break this into tasks with t3_board_plan; do not implement them yourself.",
  builder: "Your role: builder. Make the change and prove it works.",
  reviewer:
    "Your role: reviewer. Check the change for bugs and missed cases and report them; fix only what is clearly wrong.",
  tester: "Your role: tester. Prove the work does what it should, in a real run where you can.",
};

/**
 * A local card names its id so the agent can move it; a team card lives in Supabase, out of the
 * agent's reach, so it only carries the work.
 */
export function boardPromptForCard(card: {
  readonly title: string;
  readonly body: string;
  readonly issue: { readonly displayKey: string; readonly url: string } | null;
  readonly role?: BoardRole | null;
  readonly localCardId?: string;
}): string {
  const body = card.body.trim();
  return [
    card.title,
    ...(body === "" ? [] : ["", body]),
    ...(card.role == null ? [] : ["", ROLE_PROMPTS[card.role]]),
    ...(card.issue === null ? [] : ["", `Issue ${card.issue.displayKey}: ${card.issue.url}`]),
    ...(card.localCardId === undefined
      ? []
      : [
          "",
          `(Board card ${card.localCardId}. Move it to review with t3_board_update_card when the work is ready.)`,
        ]),
  ].join("\n");
}
