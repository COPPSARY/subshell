import * as Schema from "effect/Schema";

import {
  ForwardCompatibleArray,
  IsoDateTime,
  MemoryEntryId,
  ProjectId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

// A project's memory: what people and agents learned about it, kept so the next agent does not
// have to explore the repository again to find it.

export const MemoryKind = Schema.Literals([
  "architecture",
  "schema",
  "api",
  "convention",
  "decision",
  "bug",
]);
export type MemoryKind = typeof MemoryKind.Type;

export const MEMORY_KINDS: ReadonlyArray<MemoryKind> = MemoryKind.literals;

export const MEMORY_TITLE_MAX = 200;
export const MEMORY_BODY_MAX = 4_000;
export const MEMORY_TAGS_MAX = 8;

const EntryTitle = TrimmedNonEmptyString.check(Schema.isMaxLength(MEMORY_TITLE_MAX));
const EntryBody = TrimmedNonEmptyString.check(Schema.isMaxLength(MEMORY_BODY_MAX));
const EntryTags = Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(40))).check(
  Schema.isMaxLength(MEMORY_TAGS_MAX),
);

export const MemoryEntry = Schema.Struct({
  id: MemoryEntryId,
  projectId: ProjectId,
  kind: MemoryKind,
  title: Schema.String,
  body: Schema.String,
  tags: Schema.Array(Schema.String),
  createdBy: Schema.Literals(["user", "agent"]),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type MemoryEntry = typeof MemoryEntry.Type;

export const MemoryListInput = Schema.Struct({ projectId: ProjectId });
export type MemoryListInput = typeof MemoryListInput.Type;

export const MemoryListResult = Schema.Struct({ entries: ForwardCompatibleArray(MemoryEntry) });
export type MemoryListResult = typeof MemoryListResult.Type;

export const MemoryCreateEntryInput = Schema.Struct({
  projectId: ProjectId,
  kind: MemoryKind,
  title: EntryTitle,
  body: EntryBody,
  tags: Schema.optional(EntryTags),
});
export type MemoryCreateEntryInput = typeof MemoryCreateEntryInput.Type;

export const MemoryUpdateEntryInput = Schema.Struct({
  id: MemoryEntryId,
  kind: Schema.optional(MemoryKind),
  title: Schema.optional(EntryTitle),
  body: Schema.optional(EntryBody),
  tags: Schema.optional(EntryTags),
});
export type MemoryUpdateEntryInput = typeof MemoryUpdateEntryInput.Type;

export const MemoryDeleteEntryInput = Schema.Struct({ id: MemoryEntryId });
export type MemoryDeleteEntryInput = typeof MemoryDeleteEntryInput.Type;

export const MemoryDeleteEntryResult = Schema.Struct({ id: MemoryEntryId });
export type MemoryDeleteEntryResult = typeof MemoryDeleteEntryResult.Type;

export class MemoryError extends Schema.TaggedError<MemoryError>()("MemoryError", {
  message: Schema.String,
  entryId: Schema.optional(MemoryEntryId),
  cause: Schema.optional(Schema.Defect()),
}) {}
