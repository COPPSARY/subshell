import {
  type MemoryCreateEntryInput,
  MemoryEntry,
  MemoryEntryId,
  MemoryError,
  type MemoryKind,
  type MemoryListResult,
  type MemoryUpdateEntryInput,
  type ProjectId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

/** Enough for any real project; stops a looping agent from filling the table. */
const MAX_ENTRIES_PER_PROJECT = 300;
const SEARCH_LIMIT = 8;

export class MemoryService extends Context.Service<
  MemoryService,
  {
    readonly list: (projectId: ProjectId) => Effect.Effect<MemoryListResult, MemoryError>;
    readonly subscribe: (projectId: ProjectId) => Stream.Stream<MemoryListResult, MemoryError>;
    /** The entries that best match `query`, most relevant first. */
    readonly search: (input: {
      readonly projectId: ProjectId;
      readonly query: string;
      readonly kind?: MemoryKind | undefined;
    }) => Effect.Effect<ReadonlyArray<MemoryEntry>, MemoryError>;
    readonly createEntry: (
      input: MemoryCreateEntryInput & { readonly createdBy: MemoryEntry["createdBy"] },
    ) => Effect.Effect<MemoryEntry, MemoryError>;
    readonly updateEntry: (
      input: MemoryUpdateEntryInput,
    ) => Effect.Effect<MemoryEntry, MemoryError>;
    readonly deleteEntry: (
      id: MemoryEntryId,
    ) => Effect.Effect<{ readonly id: MemoryEntryId }, MemoryError>;
  }
>()("t3/memory/MemoryService") {}

const { tags: _tags, ...storedEntryFields } = MemoryEntry.fields;
const StoredEntry = Schema.Struct({
  ...storedEntryFields,
  tagsJson: Schema.fromJsonString(Schema.Array(Schema.String)),
});
const decodeStored = Schema.decodeUnknownEffect(Schema.Array(StoredEntry));
const decodeEntries = (rows: unknown) =>
  decodeStored(rows).pipe(
    Effect.map((entries) =>
      entries.map(({ tagsJson, ...entry }): MemoryEntry => ({ ...entry, tags: tagsJson })),
    ),
  );
const encodeTags = (tags: ReadonlyArray<string>) => JSON.stringify(normalizeTags(tags));

const normalizeTags = (tags: ReadonlyArray<string>) => [
  ...new Set(tags.map((tag) => tag.trim().toLowerCase()).filter((tag) => tag !== "")),
];

const fail = (message: string, extra?: { entryId?: MemoryEntryId; cause?: unknown }) =>
  new MemoryError({ message, ...extra });

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];

/**
 * Ranks entries by how many query words they contain, weighting a title or tag hit above a body
 * hit. Entries that match no word are left out.
 */
export function rankMemoryEntries(
  entries: ReadonlyArray<MemoryEntry>,
  query: string,
  limit = SEARCH_LIMIT,
): ReadonlyArray<MemoryEntry> {
  const terms = [...new Set(words(query))].filter((term) => term.length > 1);
  if (terms.length === 0) return entries.slice(0, limit);
  return entries
    .map((entry) => {
      const title = entry.title.toLowerCase();
      const tags = entry.tags.join(" ");
      const body = entry.body.toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (title.includes(term)) score += 3;
        if (tags.includes(term)) score += 2;
        if (entry.kind === term) score += 2;
        if (body.includes(term)) score += 1;
      }
      return { entry, score };
    })
    .filter(({ score }) => score > 0)
    .toSorted((a, b) => b.score - a.score || b.entry.updatedAt.localeCompare(a.entry.updatedAt))
    .slice(0, limit)
    .map(({ entry }) => entry);
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  // Every change re-emits the changed project's memory; subscribers of other projects skip it.
  const changes = yield* PubSub.sliding<ProjectId>(16);
  const notifyChanged = (projectId: ProjectId) =>
    PubSub.publish(changes, projectId).pipe(Effect.asVoid);

  const columns = sql.literal(`entry_id AS "id", project_id AS "projectId", kind, title, body,
    tags_json AS "tagsJson", created_by AS "createdBy", created_at AS "createdAt",
    updated_at AS "updatedAt"`);

  const list = Effect.fn("MemoryService.list")(function* (projectId: ProjectId) {
    const rows = yield* sql`
      SELECT ${columns} FROM project_memory
      WHERE project_id = ${projectId}
      ORDER BY updated_at DESC
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => fail("Could not read the project's memory.", { cause })),
    );
    const entries = yield* decodeEntries(rows).pipe(
      Effect.mapError((cause) => fail("Stored memory entries are unreadable.", { cause })),
    );
    return { entries };
  });

  const subscribe: MemoryService["Service"]["subscribe"] = (projectId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribe before reading so a change between the two is not lost.
        const subscription = yield* PubSub.subscribe(changes);
        return Stream.concat(
          Stream.fromEffect(list(projectId)),
          Stream.fromSubscription(subscription).pipe(
            Stream.filter((changed) => changed === projectId),
            Stream.mapEffect(() => list(projectId)),
          ),
        );
      }),
    );

  const search: MemoryService["Service"]["search"] = Effect.fn("MemoryService.search")(function* ({
    projectId,
    query,
    kind,
  }) {
    const { entries } = yield* list(projectId);
    const scoped = kind === undefined ? entries : entries.filter((entry) => entry.kind === kind);
    return rankMemoryEntries(scoped, query);
  });

  const entryById = Effect.fn("MemoryService.entryById")(function* (id: MemoryEntryId) {
    const rows = yield* sql`SELECT ${columns} FROM project_memory WHERE entry_id = ${id}`.pipe(
      Effect.mapError((cause) => fail("Could not read the entry.", { entryId: id, cause })),
    );
    const [entry] = yield* decodeEntries(rows).pipe(
      Effect.mapError((cause) => fail("The stored entry is unreadable.", { entryId: id, cause })),
    );
    if (entry === undefined) return yield* fail(`No memory entry has id ${id}.`, { entryId: id });
    return entry;
  });

  const createEntry: MemoryService["Service"]["createEntry"] = Effect.fn(
    "MemoryService.createEntry",
  )(function* ({ projectId, kind, title, body, tags, createdBy }) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const id = MemoryEntryId.make(`memory:${yield* random.uuidV4()}`);
    const write = Effect.gen(function* () {
      const counted = yield* sql<{ count: number }>`
        SELECT COUNT(*) AS "count" FROM project_memory WHERE project_id = ${projectId}
      `;
      if ((counted[0]?.count ?? 0) >= MAX_ENTRIES_PER_PROJECT) {
        return yield* fail(
          `This project's memory already has ${MAX_ENTRIES_PER_PROJECT} entries. Update or delete old ones first.`,
        );
      }
      yield* sql`
        INSERT INTO project_memory (entry_id, project_id, kind, title, body, tags_json,
          created_by, created_at, updated_at)
        VALUES (${id}, ${projectId}, ${kind}, ${title}, ${body}, ${encodeTags(tags ?? [])},
          ${createdBy}, ${now}, ${now})
      `;
    });
    // Uninterruptible so a cancelled request cannot commit without telling subscribers.
    yield* sql.withTransaction(write).pipe(
      Effect.catchIf(
        (error) => error._tag !== "MemoryError",
        (cause) => Effect.fail(fail("Could not save the entry.", { cause })),
      ),
      Effect.tap(() => notifyChanged(projectId)),
      Effect.uninterruptible,
    );
    return yield* entryById(id);
  });

  const updateEntry: MemoryService["Service"]["updateEntry"] = Effect.fn(
    "MemoryService.updateEntry",
  )(function* ({ id, kind, title, body, tags }) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const current = yield* entryById(id);
    yield* sql`
      UPDATE project_memory
      SET kind = ${kind ?? current.kind}, title = ${title ?? current.title},
        body = ${body ?? current.body}, tags_json = ${encodeTags(tags ?? current.tags)},
        updated_at = ${now}
      WHERE entry_id = ${id}
    `.pipe(
      Effect.mapError((cause) => fail("Could not update the entry.", { entryId: id, cause })),
      Effect.tap(() => notifyChanged(current.projectId)),
      Effect.uninterruptible,
    );
    return yield* entryById(id);
  });

  const deleteEntry: MemoryService["Service"]["deleteEntry"] = Effect.fn(
    "MemoryService.deleteEntry",
  )(function* (id) {
    const deleted = yield* sql<{ projectId: string }>`
      DELETE FROM project_memory WHERE entry_id = ${id} RETURNING project_id AS "projectId"
    `.pipe(
      Effect.mapError((cause) => fail("Could not delete the entry.", { entryId: id, cause })),
      Effect.tap((rows) =>
        rows[0] === undefined ? Effect.void : notifyChanged(rows[0].projectId as ProjectId),
      ),
      Effect.uninterruptible,
    );
    if (deleted.length === 0) return yield* fail(`No memory entry has id ${id}.`, { entryId: id });
    return { id };
  });

  return MemoryService.of({ list, subscribe, search, createEntry, updateEntry, deleteEntry });
});

export const layer = Layer.effect(MemoryService, make);
