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

export class BoardError extends Schema.TaggedError<BoardError>()("BoardError", {
  message: Schema.String,
  cardId: Schema.optional(BoardCardId),
  cause: Schema.optional(Schema.Defect()),
}) {}
