import {
  type BoardAutopilotSettings,
  BoardCard,
  type BoardCardAutopilot,
  BoardCardId,
  BoardCardIssue,
  type BoardColumn,
  type BoardCreateCardInput,
  BoardError,
  type BoardListResult,
  type BoardPlanInput,
  type BoardSetAutopilotInput,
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
const AUTOPILOT_OFF: BoardAutopilotSettings = { enabled: false, maxRunning: 1 };

/** A server-side edit can also set what autopilot recorded; any other edit to the work clears it. */
type BoardServiceUpdateInput = BoardUpdateCardInput & {
  readonly autopilot?: BoardCardAutopilot | null;
};

export class BoardService extends Context.Service<
  BoardService,
  {
    readonly list: (projectId: ProjectId) => Effect.Effect<BoardListResult, BoardError>;
    readonly subscribe: (projectId: ProjectId) => Stream.Stream<BoardListResult, BoardError>;
    readonly createCard: (
      input: BoardCreateCardInput & { readonly createdBy: BoardCard["createdBy"] },
    ) => Effect.Effect<BoardCard, BoardError>;
    readonly updateCard: (input: BoardServiceUpdateInput) => Effect.Effect<BoardCard, BoardError>;
    readonly setAutopilot: (
      input: BoardSetAutopilotInput,
    ) => Effect.Effect<BoardAutopilotSettings, BoardError>;
    /** Projects whose autopilot is on or still has a card's thread to follow. */
    readonly autopilotProjects: Effect.Effect<ReadonlyArray<ProjectId>, BoardError>;
    /** Each project whose board changed, as it changes. */
    readonly changedProjects: Stream.Stream<ProjectId>;
    /**
     * Adds a plan's tasks as To do cards in one change. A task's `dependsOn` names other tasks
     * of the plan by key, or cards already on the board by id.
     */
    readonly plan: (
      input: BoardPlanInput & { readonly createdBy: BoardCard["createdBy"] },
    ) => Effect.Effect<ReadonlyArray<BoardCard>, BoardError>;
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
  role: Schema.NullOr(Schema.String),
  dependsOnJson: Schema.String,
  autopilotAttempts: Schema.NullOr(Schema.Number),
  autopilotNote: Schema.NullOr(Schema.String),
  createdBy: Schema.String,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
const {
  issue: _issue,
  dependsOn: _dependsOn,
  autopilot: _autopilot,
  ...storedCardFields
} = BoardCard.fields;
const DependsOnJson = Schema.fromJsonString(Schema.Array(BoardCardId));
const StoredCard = Schema.Struct({
  ...storedCardFields,
  issueJson: Schema.NullOr(Schema.fromJsonString(BoardCardIssue)),
  dependsOnJson: DependsOnJson,
  autopilotAttempts: Schema.NullOr(Schema.Int),
  autopilotNote: Schema.NullOr(Schema.String),
});
const decodeStoredCards = Schema.decodeUnknownEffect(Schema.Array(StoredCard));
const decodeCards = (rows: unknown) =>
  decodeStoredCards(rows).pipe(
    Effect.map((cards) =>
      cards.map(
        ({ issueJson, dependsOnJson, autopilotAttempts, autopilotNote, ...card }): BoardCard => ({
          ...card,
          issue: issueJson,
          dependsOn: dependsOnJson,
          autopilot:
            autopilotAttempts === null
              ? null
              : { attempts: autopilotAttempts, note: autopilotNote },
        }),
      ),
    ),
  );
const IssueJson = Schema.fromJsonString(BoardCardIssue);
const encodeIssue = Schema.encodeSync(IssueJson);
const decodeIssue = Schema.decodeEffect(IssueJson);
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));
const decodeDependsOn = Schema.decodeEffect(DependsOnJson);
const encodeDependsOn = (ids: ReadonlyArray<BoardCardId>) => JSON.stringify([...new Set(ids)]);

/** A card that, by following `dependsOn`, leads back to itself, or `null` when there is none. */
export function findDependencyCycle(
  edges: ReadonlyMap<string, ReadonlyArray<string>>,
): string | null {
  const state = new Map<string, "visiting" | "done">();
  const visit = (id: string): string | null => {
    const seen = state.get(id);
    if (seen === "done") return null;
    if (seen === "visiting") return id;
    state.set(id, "visiting");
    for (const next of edges.get(id) ?? []) {
      const cycle = visit(next);
      if (cycle !== null) return cycle;
    }
    state.set(id, "done");
    return null;
  };
  for (const id of edges.keys()) {
    const cycle = visit(id);
    if (cycle !== null) return cycle;
  }
  return null;
}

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

  const cardColumns = sql.literal(`card_id AS "id", project_id AS "projectId",
    board_column AS "column", title, body, position, thread_id AS "threadId",
    issue_json AS "issueJson", role, depends_on_json AS "dependsOnJson",
    autopilot_attempts AS "autopilotAttempts", autopilot_note AS "autopilotNote",
    created_by AS "createdBy", created_at AS "createdAt", updated_at AS "updatedAt"`);

  const readAutopilot = (projectId: ProjectId) =>
    sql<{ enabled: number; maxRunning: number }>`
      SELECT enabled, max_running AS "maxRunning" FROM board_autopilot
      WHERE project_id = ${projectId}
    `.pipe(
      Effect.map(([row]): BoardAutopilotSettings =>
        row === undefined
          ? AUTOPILOT_OFF
          : { enabled: row.enabled === 1, maxRunning: row.maxRunning },
      ),
    );

  const selectCards = (projectId: ProjectId) => sql`
    SELECT ${cardColumns} FROM board_cards WHERE project_id = ${projectId}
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
    const autopilot = yield* readAutopilot(projectId).pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => fail("Could not read the board's autopilot.", { cause })),
    );
    return { cards, autopilot };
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
      SELECT ${cardColumns} FROM board_cards WHERE card_id = ${id}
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

  /**
   * Checks that `changes` (card id to its new dependencies) name cards of this project, never
   * the card itself, and leave the board without a cycle.
   */
  const checkDependencies = Effect.fn("BoardService.checkDependencies")(function* (
    projectId: ProjectId,
    changes: ReadonlyMap<string, ReadonlyArray<BoardCardId>>,
  ) {
    const rows = yield* sql<{ id: string; dependsOnJson: string }>`
      SELECT card_id AS "id", depends_on_json AS "dependsOnJson"
      FROM board_cards WHERE project_id = ${projectId}
    `;
    const edges = new Map<string, ReadonlyArray<string>>();
    for (const row of rows) edges.set(row.id, yield* decodeDependsOn(row.dependsOnJson));
    for (const [id, dependsOn] of changes) edges.set(id, dependsOn);
    for (const [id, dependsOn] of changes) {
      for (const dependency of dependsOn) {
        if (dependency === id) return yield* fail("A card cannot depend on itself.");
        if (!edges.has(dependency)) {
          return yield* fail(`No card on this board has id ${dependency}.`);
        }
      }
    }
    if (findDependencyCycle(edges) !== null) {
      return yield* fail("These dependencies would make cards wait on each other in a loop.");
    }
  });

  const createCard: BoardService["Service"]["createCard"] = Effect.fn("BoardService.createCard")(
    function* ({ projectId, title, body, column, role, dependsOn, createdBy }) {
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
        if (dependsOn !== undefined && dependsOn.length > 0) {
          yield* checkDependencies(projectId, new Map([[id, dependsOn]]));
        }
        const position = yield* positionIn(projectId, target, null, null);
        yield* sql`
          INSERT INTO board_cards (card_id, project_id, board_column, title, body, position,
            thread_id, role, depends_on_json, created_by, created_at, updated_at)
          VALUES (${id}, ${projectId}, ${target}, ${title}, ${body ?? ""}, ${position}, NULL,
            ${role ?? null}, ${encodeDependsOn(dependsOn ?? [])}, ${createdBy}, ${now}, ${now})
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
    function* ({ id, title, body, column, beforeId, threadId, role, dependsOn, autopilot }) {
      const now = DateTime.formatIso(yield* DateTime.now);
      const write = Effect.gen(function* () {
        const [row] = yield* readCard(id);
        if (row === undefined) {
          return yield* fail(`No board card has id ${id}.`, { cardId: id });
        }
        const projectId = row.projectId as ProjectId;
        if (dependsOn !== undefined) {
          yield* checkDependencies(projectId, new Map([[id, dependsOn]]));
        }
        // Changed work is new work, so autopilot may start it again.
        const reworked =
          (title !== undefined && title !== row.title) ||
          (body !== undefined && body !== row.body) ||
          (role !== undefined && role !== row.role) ||
          (dependsOn !== undefined && encodeDependsOn(dependsOn) !== row.dependsOnJson);
        const attempts =
          autopilot !== undefined
            ? (autopilot?.attempts ?? null)
            : reworked
              ? null
              : row.autopilotAttempts;
        const note =
          autopilot !== undefined ? (autopilot?.note ?? null) : reworked ? null : row.autopilotNote;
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
            role = ${role === undefined ? row.role : role},
            depends_on_json = ${dependsOn === undefined ? row.dependsOnJson : encodeDependsOn(dependsOn)},
            autopilot_attempts = ${attempts}, autopilot_note = ${note},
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

  const plan: BoardService["Service"]["plan"] = Effect.fn("BoardService.plan")(function* ({
    projectId,
    tasks,
    createdBy,
  }) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const ids = new Map<string, BoardCardId>();
    for (const task of tasks) {
      if (ids.has(task.key)) return yield* fail(`Two tasks share the key "${task.key}".`);
      ids.set(task.key, BoardCardId.make(`board-card:${yield* random.uuidV4()}`));
    }
    const dependsOnOf = (task: (typeof tasks)[number]) =>
      (task.dependsOn ?? []).map((ref) => ids.get(ref) ?? BoardCardId.make(ref));
    const write = Effect.gen(function* () {
      const counted = yield* sql<{ count: number }>`
        SELECT COUNT(*) AS "count" FROM board_cards WHERE project_id = ${projectId}
      `;
      if ((counted[0]?.count ?? 0) + tasks.length > MAX_CARDS_PER_PROJECT) {
        return yield* fail(
          `This plan would put more than ${MAX_CARDS_PER_PROJECT} cards on the board. Delete finished ones first.`,
        );
      }
      // Checked before any insert: the new cards count as existing with their dependencies.
      yield* checkDependencies(
        projectId,
        new Map(tasks.map((task) => [ids.get(task.key)!, dependsOnOf(task)])),
      );
      for (const task of tasks) {
        const position = yield* positionIn(projectId, "todo", null, null);
        yield* sql`
          INSERT INTO board_cards (card_id, project_id, board_column, title, body, position,
            thread_id, role, depends_on_json, created_by, created_at, updated_at)
          VALUES (${ids.get(task.key)!}, ${projectId}, ${"todo"}, ${task.title},
            ${task.body ?? ""}, ${position}, NULL, ${task.role ?? null},
            ${encodeDependsOn(dependsOnOf(task))}, ${createdBy}, ${now}, ${now})
        `;
      }
    });
    yield* sql.withTransaction(write).pipe(
      Effect.catchIf(
        (error) => error._tag !== "BoardError",
        (cause) => Effect.fail(fail("Could not save the plan.", { cause })),
      ),
      Effect.tap(() => notifyChanged(projectId)),
      Effect.uninterruptible,
    );
    const created = new Set<string>(ids.values());
    const { cards } = yield* list(projectId);
    return cards.filter((card) => created.has(card.id));
  });

  const deleteCard: BoardService["Service"]["deleteCard"] = Effect.fn("BoardService.deleteCard")(
    function* (id) {
      const remove = Effect.gen(function* () {
        const rows = yield* sql<{ projectId: string }>`
          DELETE FROM board_cards WHERE card_id = ${id} RETURNING project_id AS "projectId"
        `;
        const projectId = rows[0]?.projectId;
        if (projectId === undefined) return rows;
        // Cards that waited on the deleted one no longer do.
        const dependents = yield* sql<{ id: string; dependsOnJson: string }>`
          SELECT card_id AS "id", depends_on_json AS "dependsOnJson" FROM board_cards
          WHERE project_id = ${projectId} AND depends_on_json LIKE ${`%"${id}"%`}
        `;
        for (const dependent of dependents) {
          const dependsOn = yield* decodeDependsOn(dependent.dependsOnJson);
          yield* sql`
            UPDATE board_cards
            SET depends_on_json = ${encodeDependsOn(dependsOn.filter((other) => other !== id))}
            WHERE card_id = ${dependent.id}
          `;
        }
        return rows;
      });
      const deleted = yield* sql.withTransaction(remove).pipe(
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

  const setAutopilot: BoardService["Service"]["setAutopilot"] = Effect.fn(
    "BoardService.setAutopilot",
  )(function* ({ projectId, enabled, maxRunning }) {
    const now = DateTime.formatIso(yield* DateTime.now);
    yield* sql`
      INSERT INTO board_autopilot (project_id, enabled, max_running, updated_at)
      VALUES (${projectId}, ${enabled ? 1 : 0}, ${maxRunning}, ${now})
      ON CONFLICT (project_id) DO UPDATE SET enabled = excluded.enabled,
        max_running = excluded.max_running, updated_at = excluded.updated_at
    `.pipe(
      Effect.mapError((cause) => fail("Could not save the board's autopilot.", { cause })),
      Effect.tap(() => notifyChanged(projectId)),
      Effect.uninterruptible,
    );
    return { enabled, maxRunning };
  });

  const autopilotProjects: BoardService["Service"]["autopilotProjects"] = sql<{
    projectId: string;
  }>`
    SELECT project_id AS "projectId" FROM board_autopilot WHERE enabled = 1
    UNION
    SELECT DISTINCT project_id FROM board_cards
    WHERE autopilot_attempts IS NOT NULL AND thread_id IS NOT NULL
      AND board_column = 'in_progress'
  `.pipe(
    NodeSqliteClient.readOnly,
    Effect.map((rows) => rows.map((row) => row.projectId as ProjectId)),
    Effect.mapError((cause) => fail("Could not read which boards run autopilot.", { cause })),
  );

  const changedProjects = Stream.fromPubSub(changes);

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
    setAutopilot,
    autopilotProjects,
    changedProjects,
    plan,
    deleteCard,
    claimAutoSync,
    syncIssues,
  });
});

export const layer = Layer.effect(BoardService, make);
