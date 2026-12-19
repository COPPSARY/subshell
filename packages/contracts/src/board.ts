import * as Schema from "effect/Schema";

import {
  BoardCardId,
  ForwardCompatibleArray,
  IsoDateTime,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

// A project's board: ideas and to-dos a person or an agent saves, moved across columns until done.

export const BoardColumn = Schema.Literals(["ideas", "todo", "in_progress", "review", "done"]);
export type BoardColumn = typeof BoardColumn.Type;

export const BOARD_COLUMNS: ReadonlyArray<BoardColumn> = BoardColumn.literals;

/** The kind of work a card asks for, so the agent that picks it up knows what is expected. */
export const BoardRole = Schema.Literals(["planner", "builder", "reviewer", "tester"]);
export type BoardRole = typeof BoardRole.Type;

export const BOARD_ROLES: ReadonlyArray<BoardRole> = BoardRole.literals;

/** Enough for a real plan; a card waiting on more than this should be split. */
export const BOARD_MAX_DEPENDENCIES = 20;
const DependsOn = Schema.Array(BoardCardId).check(Schema.isMaxLength(BOARD_MAX_DEPENDENCIES));

const CardTitle = TrimmedNonEmptyString.check(Schema.isMaxLength(200));
const CardBody = Schema.String.check(Schema.isMaxLength(8_000));

/** The tracker issue a card stands for. Its state is the tracker's, as of the last sync. */
export const BoardCardIssue = Schema.Struct({
  tracker: TrimmedNonEmptyString,
  host: TrimmedNonEmptyString,
  scope: TrimmedNonEmptyString,
  key: TrimmedNonEmptyString,
  displayKey: TrimmedNonEmptyString,
  url: TrimmedNonEmptyString,
  state: Schema.Literals(["open", "closed"]),
});
export type BoardCardIssue = typeof BoardCardIssue.Type;

/** What autopilot did with a card: how many of its threads failed, and why it last stopped. */
export const BoardCardAutopilot = Schema.Struct({
  attempts: Schema.Int,
  note: Schema.NullOr(Schema.String),
});
export type BoardCardAutopilot = typeof BoardCardAutopilot.Type;

export const BOARD_AUTOPILOT_MAX_RUNNING = 5;
/** Failed threads before autopilot stops retrying a card and asks a planner to rework it. */
export const BOARD_AUTOPILOT_MAX_ATTEMPTS = 2;

/** Autopilot starts ready cards that have a role and moves them along as their threads end. */
export const BoardAutopilotSettings = Schema.Struct({
  enabled: Schema.Boolean,
  maxRunning: Schema.Int.check(
    Schema.isBetween({ minimum: 1, maximum: BOARD_AUTOPILOT_MAX_RUNNING }),
  ),
});
export type BoardAutopilotSettings = typeof BoardAutopilotSettings.Type;

export const BoardCard = Schema.Struct({
  id: BoardCardId,
  projectId: ProjectId,
  column: BoardColumn,
  title: Schema.String,
  body: Schema.String,
  /** Order within the column, ascending. */
  position: Schema.Number,
  /** The thread working on this card, once one was started from it. */
  threadId: Schema.NullOr(ThreadId),
  issue: Schema.NullOr(BoardCardIssue),
  role: Schema.NullOr(BoardRole),
  /** Cards that must be done before this one is ready to start. */
  dependsOn: Schema.Array(BoardCardId),
  /** Set once autopilot has started a thread for the card. */
  autopilot: Schema.optional(Schema.NullOr(BoardCardAutopilot)),
  createdBy: Schema.Literals(["user", "agent"]),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BoardCard = typeof BoardCard.Type;

export const BoardListInput = Schema.Struct({ projectId: ProjectId });
export type BoardListInput = typeof BoardListInput.Type;

export const BoardListResult = Schema.Struct({
  cards: ForwardCompatibleArray(BoardCard),
  autopilot: Schema.optional(BoardAutopilotSettings),
});
export type BoardListResult = typeof BoardListResult.Type;

export const BoardCreateCardInput = Schema.Struct({
  projectId: ProjectId,
  title: CardTitle,
  body: Schema.optional(CardBody),
  column: Schema.optional(BoardColumn),
  role: Schema.optional(Schema.NullOr(BoardRole)),
  dependsOn: Schema.optional(DependsOn),
});
export type BoardCreateCardInput = typeof BoardCreateCardInput.Type;

export const BoardUpdateCardInput = Schema.Struct({
  id: BoardCardId,
  title: Schema.optional(CardTitle),
  body: Schema.optional(CardBody),
  column: Schema.optional(BoardColumn),
  /** Places the card before this card in its (new) column; `null` puts it last. */
  beforeId: Schema.optional(Schema.NullOr(BoardCardId)),
  threadId: Schema.optional(Schema.NullOr(ThreadId)),
  role: Schema.optional(Schema.NullOr(BoardRole)),
  dependsOn: Schema.optional(DependsOn),
});
export type BoardUpdateCardInput = typeof BoardUpdateCardInput.Type;

export const BOARD_PLAN_MAX_TASKS = 30;

/** One task of a plan. `key` names it within the plan so other tasks can depend on it. */
export const BoardPlanTask = Schema.Struct({
  key: TrimmedNonEmptyString.check(Schema.isMaxLength(40)),
  title: CardTitle,
  body: Schema.optional(CardBody),
  role: Schema.optional(Schema.NullOr(BoardRole)),
  /** Keys of earlier or later tasks in the same plan, or ids of cards already on the board. */
  dependsOn: Schema.optional(
    Schema.Array(TrimmedNonEmptyString).check(Schema.isMaxLength(BOARD_MAX_DEPENDENCIES)),
  ),
});
export type BoardPlanTask = typeof BoardPlanTask.Type;

export const BoardPlanInput = Schema.Struct({
  projectId: ProjectId,
  tasks: Schema.Array(BoardPlanTask).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(BOARD_PLAN_MAX_TASKS),
  ),
});
export type BoardPlanInput = typeof BoardPlanInput.Type;

export const BoardDeleteCardInput = Schema.Struct({ id: BoardCardId });
export type BoardDeleteCardInput = typeof BoardDeleteCardInput.Type;

export const BoardDeleteCardResult = Schema.Struct({ id: BoardCardId });
export type BoardDeleteCardResult = typeof BoardDeleteCardResult.Type;

export const BoardSetAutopilotInput = Schema.Struct({
  projectId: ProjectId,
  ...BoardAutopilotSettings.fields,
});
export type BoardSetAutopilotInput = typeof BoardSetAutopilotInput.Type;

export const BoardSyncIssuesInput = Schema.Struct({ projectId: ProjectId });
export type BoardSyncIssuesInput = typeof BoardSyncIssuesInput.Type;

export const BoardSyncIssuesResult = Schema.Struct({
  added: Schema.Int,
  moved: Schema.Int,
  /** Why the tracker could not be read, when it could not. */
  unavailable: Schema.optional(Schema.String),
});
export type BoardSyncIssuesResult = typeof BoardSyncIssuesResult.Type;

export class BoardError extends Schema.TaggedError<BoardError>()("BoardError", {
  message: Schema.String,
  cardId: Schema.optional(BoardCardId),
  cause: Schema.optional(Schema.Defect()),
}) {}
