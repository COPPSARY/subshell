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
  createdBy: Schema.Literals(["user", "agent"]),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type BoardCard = typeof BoardCard.Type;

export const BoardListInput = Schema.Struct({ projectId: ProjectId });
export type BoardListInput = typeof BoardListInput.Type;

export const BoardListResult = Schema.Struct({ cards: ForwardCompatibleArray(BoardCard) });
export type BoardListResult = typeof BoardListResult.Type;

export const BoardCreateCardInput = Schema.Struct({
  projectId: ProjectId,
  title: CardTitle,
  body: Schema.optional(CardBody),
  column: Schema.optional(BoardColumn),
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
});
export type BoardUpdateCardInput = typeof BoardUpdateCardInput.Type;

export const BoardDeleteCardInput = Schema.Struct({ id: BoardCardId });
export type BoardDeleteCardInput = typeof BoardDeleteCardInput.Type;

export const BoardDeleteCardResult = Schema.Struct({ id: BoardCardId });
export type BoardDeleteCardResult = typeof BoardDeleteCardResult.Type;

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
