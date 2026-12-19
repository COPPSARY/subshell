import {
  BoardCard,
  BoardCardId,
  BoardCardIssue,
  type BoardColumn,
  type BoardCreateCardInput,
  BoardError,
  type BoardListResult,
  type BoardSyncIssuesResult,
  type BoardUpdateCardInput,
  type IssueSummary,
  type ProjectId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

/** Enough for any real backlog; stops a looping agent from filling the table. */
const MAX_CARDS_PER_PROJECT = 500;
const AUTO_SYNC_INTERVAL_MS = 60_000;

export class BoardService extends Context.Service<
  BoardService,
  {
    readonly list: (projectId: ProjectId) => Effect.Effect<BoardListResult, BoardError>;
    readonly subscribe: (projectId: ProjectId) => Stream.Stream<BoardListResult, BoardError>;
    readonly createCard: (
      input: BoardCreateCardInput & { readonly createdBy: BoardCard["createdBy"] },
    ) => Effect.Effect<BoardCard, BoardError>;
    readonly updateCard: (input: BoardUpdateCardInput) => Effect.Effect<BoardCard, BoardError>;
    readonly deleteCard: (
      id: BoardCardId,
    ) => Effect.Effect<{ readonly id: BoardCardId }, BoardError>;
    /**
     * Brings the board in line with the tracker's recent issues: an open issue not yet on the
     * board becomes a To do card, a closed one moves its card to Done, and a reopened one moves
     * it back to To do. Cards are never deleted and the tracker is never written.
     */
    /** True at most once a minute per project: whether opening its board should pull the tracker. */
    readonly claimAutoSync: (projectId: ProjectId) => Effect.Effect<boolean>;
    readonly syncIssues: (
      projectId: ProjectId,
      issues: ReadonlyArray<IssueSummary>,
    ) => Effect.Effect<Omit<BoardSyncIssuesResult, "unavailable">, BoardError>;
  }
>()("t3/board/BoardService") {}

const Row = Schema.Struct({
  id: Schema.String,
  projectId: Schema.String,
  column: Schema.String,
  title: Schema.String,
  body: Schema.String,
  position: Schema.Number,
  threadId: Schema.NullOr(Schema.String),
  issueJson: Schema.NullOr(Schema.String),
  createdBy: Schema.String,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
const { issue: _issue, ...storedCardFields } = BoardCard.fields;
const StoredCard = Schema.Struct({
  ...storedCardFields,
  issueJson: Schema.NullOr(Schema.fromJsonString(BoardCardIssue)),
});
const decodeStoredCards = Schema.decodeUnknownEffect(Schema.Array(StoredCard));
const decodeCards = (rows: unknown) =>
  decodeStoredCards(rows).pipe(
    Effect.map((cards) =>
      cards.map(({ issueJson, ...card }): BoardCard => ({ ...card, issue: issueJson })),
    ),
  );
const IssueJson = Schema.fromJsonString(BoardCardIssue);
const encodeIssue = Schema.encodeSync(IssueJson);
const decodeIssue = Schema.decodeEffect(IssueJson);
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));

const issueIdentity = (issue: Pick<BoardCardIssue, "tracker" | "host" | "scope" | "key">) =>
  `${issue.tracker}\u0000${issue.host}\u0000${issue.scope}\u0000${issue.key}`;

const fail = (message: string, extra?: { cardId?: BoardCardId; cause?: unknown }) =>
  new BoardError({ message, ...extra });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  // Every change re-emits the changed project's board; subscribers of other projects skip it.
  const changes = yield* PubSub.sliding<ProjectId>(16);
  const notifyChanged = (projectId: ProjectId) =>
    PubSub.publish(changes, projectId).pipe(Effect.asVoid);

  const selectCards = (projectId: ProjectId) => sql`
    SELECT card_id AS "id", project_id AS "projectId", board_column AS "column", title, body,
      position, thread_id AS "threadId", issue_json AS "issueJson", created_by AS "createdBy", created_at AS "createdAt",
      updated_at AS "updatedAt"
    FROM board_cards
    WHERE project_id = ${projectId}
    ORDER BY board_column, position
  `;

  const list = Effect.fn("BoardService.list")(function* (projectId: ProjectId) {
    const rows = yield* selectCards(projectId).pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => fail("Could not read the board.", { cause })),
    );
    const cards = yield* decodeCards(rows).pipe(
      Effect.mapError((cause) => fail("Stored board cards are unreadable.", { cause })),
    );
    return { cards };
  });

  const subscribe: BoardService["Service"]["subscribe"] = (projectId) =>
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

  const readCard = (id: BoardCardId) =>
    sql`
      SELECT card_id AS "id", project_id AS "projectId", board_column AS "column", title, body,
        position, thread_id AS "threadId", issue_json AS "issueJson", created_by AS "createdBy", created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM board_cards WHERE card_id = ${id}
    `.pipe(Effect.flatMap(decodeRows));

  const cardById = Effect.fn("BoardService.cardById")(function* (id: BoardCardId) {
    const [row] = yield* readCard(id).pipe(
      Effect.mapError((cause) => fail("Could not read the card.", { cardId: id, cause })),
    );
    if (row === undefined) return yield* fail(`No board card has id ${id}.`, { cardId: id });
    const { cards } = yield* list(row.projectId as ProjectId);
    const card = cards.find((candidate) => candidate.id === id);
    if (card === undefined) return yield* fail(`No board card has id ${id}.`, { cardId: id });
    return card;
  });

  /** A position before `beforeId` in `column`, or after the column's last card. */
  const positionIn = Effect.fn("BoardService.positionIn")(function* (
    projectId: ProjectId,
    column: BoardColumn,
    beforeId: BoardCardId | null,
    movingId: BoardCardId | null,
  ) {
    const rows = yield* sql<{ id: string; position: number }>`
      SELECT card_id AS "id", position FROM board_cards
      WHERE project_id = ${projectId} AND board_column = ${column}
      ORDER BY position
    `;
    const others = rows.filter((row) => row.id !== movingId);
    const index = beforeId === null ? -1 : others.findIndex((row) => row.id === beforeId);
    if (index === -1) return (others.at(-1)?.position ?? 0) + 1;
    const after = others[index]!.position;
    const before = index === 0 ? after - 1 : others[index - 1]!.position;
    return (before + after) / 2;
  });

  const createCard: BoardService["Service"]["createCard"] = Effect.fn("BoardService.createCard")(
    function* ({ projectId, title, body, column, createdBy }) {
      const now = DateTime.formatIso(yield* DateTime.now);
      const id = BoardCardId.make(`board-card:${yield* random.uuidV4()}`);
      const target = column ?? "ideas";
      const write = Effect.gen(function* () {
        const counted = yield* sql<{ count: number }>`
          SELECT COUNT(*) AS "count" FROM board_cards WHERE project_id = ${projectId}
        `;
        if ((counted[0]?.count ?? 0) >= MAX_CARDS_PER_PROJECT) {
          return yield* fail(
            `This board already has ${MAX_CARDS_PER_PROJECT} cards. Delete finished ones first.`,
          );
        }
        const position = yield* positionIn(projectId, target, null, null);
        yield* sql`
          INSERT INTO board_cards (card_id, project_id, board_column, title, body, position,
            thread_id, created_by, created_at, updated_at)
          VALUES (${id}, ${projectId}, ${target}, ${title}, ${body ?? ""}, ${position}, NULL,
            ${createdBy}, ${now}, ${now})
        `;
      });
      // Uninterruptible so a cancelled request cannot commit without telling subscribers.
      yield* sql.withTransaction(write).pipe(
        Effect.catchIf(
          (error) => error._tag !== "BoardError",
          (cause) => Effect.fail(fail("Could not save the card.", { cause })),
        ),
        Effect.tap(() => notifyChanged(projectId)),
        Effect.uninterruptible,
      );
      return yield* cardById(id);
    },
  );

  const updateCard: BoardService["Service"]["updateCard"] = Effect.fn("BoardService.updateCard")(
    function* ({ id, title, body, column, beforeId, threadId }) {
      const now = DateTime.formatIso(yield* DateTime.now);
      const write = Effect.gen(function* () {
        const [row] = yield* readCard(id);
        if (row === undefined) {
          return yield* fail(`No board card has id ${id}.`, { cardId: id });
        }
        const projectId = row.projectId as ProjectId;
        const targetColumn = column ?? (row.column as BoardColumn);
        const moves = column !== undefined && column !== row.column;
        const position =
          beforeId !== undefined || moves
            ? yield* positionIn(projectId, targetColumn, beforeId ?? null, id)
            : row.position;
        yield* sql`
          UPDATE board_cards
          SET title = ${title ?? row.title}, body = ${body ?? row.body},
            board_column = ${targetColumn}, position = ${position},
            thread_id = ${threadId === undefined ? row.threadId : threadId},
            updated_at = ${now}
          WHERE card_id = ${id}
        `;
        return projectId;
      });
      yield* sql.withTransaction(write).pipe(
        Effect.catchIf(
          (error) => error._tag !== "BoardError",
          (cause) => Effect.fail(fail("Could not update the card.", { cardId: id, cause })),
        ),
        Effect.tap((projectId) => notifyChanged(projectId)),
        Effect.uninterruptible,
      );
      return yield* cardById(id);
    },
  );

  const deleteCard: BoardService["Service"]["deleteCard"] = Effect.fn("BoardService.deleteCard")(
    function* (id) {
      const deleted = yield* sql<{ projectId: string }>`
        DELETE FROM board_cards WHERE card_id = ${id} RETURNING project_id AS "projectId"
      `.pipe(
        Effect.mapError((cause) => fail("Could not delete the card.", { cardId: id, cause })),
        Effect.tap((rows) =>
          rows[0] === undefined ? Effect.void : notifyChanged(rows[0].projectId as ProjectId),
        ),
        Effect.uninterruptible,
      );
      if (deleted.length === 0) return yield* fail(`No board card has id ${id}.`, { cardId: id });
      return { id };
    },
  );

  const lastAutoSync = new Map<ProjectId, number>();
  const claimAutoSync: BoardService["Service"]["claimAutoSync"] = (projectId) =>
    Effect.map(Clock.currentTimeMillis, (now) => {
      const last = lastAutoSync.get(projectId);
      if (last !== undefined && now - last < AUTO_SYNC_INTERVAL_MS) return false;
      lastAutoSync.set(projectId, now);
      return true;
    });

  const syncIssues: BoardService["Service"]["syncIssues"] = Effect.fn("BoardService.syncIssues")(
    function* (projectId, issues) {
      const now = DateTime.formatIso(yield* DateTime.now);
      const ids = yield* Effect.forEach(issues, () => random.uuidV4());
      const write = Effect.gen(function* () {
        const rows = yield* sql<{ id: string; column: string; issueJson: string | null }>`
          SELECT card_id AS "id", board_column AS "column", issue_json AS "issueJson"
          FROM board_cards WHERE project_id = ${projectId}
        `;
        const linked = new Map<
          string,
          { id: BoardCardId; column: string; issue: BoardCardIssue }
        >();
        for (const row of rows) {
          if (row.issueJson === null) continue;
          const issue = yield* decodeIssue(row.issueJson);
          linked.set(issueIdentity(issue), {
            id: BoardCardId.make(row.id),
            column: row.column,
            issue,
          });
        }
        let total = rows.length;
        let added = 0;
        let moved = 0;
        let changed = false;
        for (const [index, summary] of issues.entries()) {
          const issue: BoardCardIssue = {
            tracker: summary.tracker,
            host: summary.host,
            scope: summary.scope,
            key: summary.key,
            displayKey: summary.displayKey,
            url: summary.url,
            state: summary.state.category,
          };
          const existing = linked.get(issueIdentity(issue));
          if (existing === undefined) {
            if (issue.state === "closed" || total >= MAX_CARDS_PER_PROJECT) continue;
            const position = yield* positionIn(projectId, "todo", null, null);
            yield* sql`
              INSERT INTO board_cards (card_id, project_id, board_column, title, body, position,
                thread_id, issue_json, created_by, created_at, updated_at)
              VALUES (${`board-card:${ids[index]}`}, ${projectId}, ${"todo"},
                ${summary.title.slice(0, 200)}, ${""}, ${position}, NULL, ${encodeIssue(issue)},
                ${"user"}, ${now}, ${now})
            `;
            total += 1;
            added += 1;
            changed = true;
            continue;
          }
          // A reopened issue leaves Done; an open card someone moved to Done by hand stays there.
          const target =
            issue.state === "closed"
              ? "done"
              : existing.issue.state === "closed" && existing.column === "done"
                ? "todo"
                : existing.column;
          const sameIssue = encodeIssue(issue) === encodeIssue(existing.issue);
          if (target === existing.column && sameIssue) continue;
          const position =
            target === existing.column
              ? undefined
              : yield* positionIn(projectId, target as BoardColumn, null, existing.id);
          yield* sql`
            UPDATE board_cards
            SET issue_json = ${encodeIssue(issue)}, board_column = ${target},
              position = COALESCE(${position ?? null}, position), updated_at = ${now}
            WHERE card_id = ${existing.id}
          `;
          if (target !== existing.column) moved += 1;
          changed = true;
        }
        return { added, moved, changed };
      });
      const result = yield* sql.withTransaction(write).pipe(
        Effect.mapError((cause) => fail("Could not sync issues onto the board.", { cause })),
        Effect.tap(({ changed }) => (changed ? notifyChanged(projectId) : Effect.void)),
        Effect.uninterruptible,
      );
      return { added: result.added, moved: result.moved };
    },
  );

  return BoardService.of({
    list,
    subscribe,
    createCard,
    updateCard,
    deleteCard,
    claimAutoSync,
    syncIssues,
  });
});

export const layer = Layer.effect(BoardService, make);
