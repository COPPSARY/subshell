import { assert, it } from "@effect/vitest";
import { type IssueSummary, IssueTrackerKind, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";

import * as Sqlite from "../persistence/Sqlite.ts";
import { autopilotOutcome, readyForAutopilot } from "./BoardAutopilot.ts";
import * as Board from "./BoardService.ts";

const layer = Board.layer.pipe(
  Layer.provideMerge(Layer.merge(Sqlite.layerMemory, NodeCrypto.layerSecureRandom)),
);

const projectId = ProjectId.make("project-1");

it.layer(layer)("BoardService", (it) => {
  it.effect("orders cards by drop position and moves them across columns", () =>
    Effect.gen(function* () {
      const board = yield* Board.BoardService;
      const add = (title: string) => board.createCard({ projectId, title, createdBy: "user" });
      const a = yield* add("A");
      const b = yield* add("B");
      const c = yield* add("C");
      assert.strictEqual(a.column, "ideas");

      // Dropping C before B puts it between A and B.
      yield* board.updateCard({ id: c.id, beforeId: b.id });
      const ideas = (yield* board.list(projectId)).cards.filter((card) => card.column === "ideas");
      assert.deepStrictEqual(
        ideas.map((card) => card.title),
        ["A", "C", "B"],
      );

      // Prompt AI: link a thread and start work in one update.
      const threadId = ThreadId.make("thread-1");
      const started = yield* board.updateCard({ id: a.id, column: "in_progress", threadId });
      assert.strictEqual(started.column, "in_progress");
      assert.strictEqual(started.threadId, threadId);
      assert.strictEqual(started.title, "A");

      yield* board.deleteCard(b.id);
      assert.deepStrictEqual(
        (yield* board.list(projectId)).cards.map((card) => card.title).toSorted(),
        ["A", "C"],
      );
    }),
  );

  it.effect("pushes a project's board only to that project's subscribers", () =>
    Effect.gen(function* () {
      const board = yield* Board.BoardService;
      const other = ProjectId.make("project-2");
      const subscribed = yield* Deferred.make<void>();
      const seen = yield* board.subscribe(other).pipe(
        Stream.tap(() => Deferred.succeed(subscribed, undefined)),
        Stream.map(({ cards }) => cards.map((card) => card.title)),
        Stream.takeUntil((titles) => titles.includes("Mine")),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Deferred.await(subscribed);
      yield* board.createCard({ projectId, title: "Not mine", createdBy: "agent" });
      yield* board.createCard({ projectId: other, title: "Mine", createdBy: "agent" });
      const lists = Array.from(yield* Fiber.join(seen));
      assert.isTrue(lists.every((titles) => !titles.includes("Not mine")));
    }),
  );

  it.effect("syncs tracker issues without undoing a person's moves", () =>
    Effect.gen(function* () {
      const board = yield* Board.BoardService;
      const project = ProjectId.make("project-issues");
      const issue = (key: string, category: "open" | "closed"): IssueSummary => ({
        tracker: IssueTrackerKind.make("github"),
        host: "github.com",
        scope: "acme/app",
        key,
        displayKey: `#${key}`,
        title: `Issue ${key}`,
        url: `https://github.com/acme/app/issues/${key}`,
        author: null,
        state: { category, name: category },
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        closedAt: null,
        assignees: [],
        labels: [],
        commentCount: 0,
      });
      const columns = Effect.map(board.list(project), ({ cards }) =>
        Object.fromEntries(cards.map((card) => [card.issue?.displayKey, card.column])),
      );

      // Open issues arrive in To do; one already closed is not imported.
      assert.deepStrictEqual(
        yield* board.syncIssues(project, [
          issue("1", "open"),
          issue("2", "open"),
          issue("3", "closed"),
        ]),
        { added: 2, moved: 0 },
      );
      assert.deepStrictEqual(yield* columns, { "#1": "todo", "#2": "todo" });

      // Someone finishes #2 by hand while it is still open on the tracker.
      const two = (yield* board.list(project)).cards.find((card) => card.issue?.key === "2")!;
      yield* board.updateCard({ id: two.id, column: "done" });

      // #1 closes on the tracker; a resync must not pull #2 back out of Done.
      assert.deepStrictEqual(
        yield* board.syncIssues(project, [issue("1", "closed"), issue("2", "open")]),
        { added: 0, moved: 1 },
      );
      assert.deepStrictEqual(yield* columns, { "#1": "done", "#2": "done" });

      // Reopening #1 sends it back to To do.
      yield* board.syncIssues(project, [issue("1", "open")]);
      assert.deepStrictEqual(yield* columns, { "#1": "todo", "#2": "done" });
    }),
  );

  it.effect("plans dependent tasks and refuses a dependency loop", () =>
    Effect.gen(function* () {
      const board = yield* Board.BoardService;
      const project = ProjectId.make("project-plan");
      const cards = yield* board.plan({
        projectId: project,
        createdBy: "agent",
        tasks: [
          { key: "test", title: "Test it", role: "tester", dependsOn: ["api", "ui"] },
          { key: "api", title: "Build the API", role: "builder" },
          { key: "ui", title: "Build the UI", role: "builder", dependsOn: ["api"] },
        ],
      });
      const byTitle = new Map(cards.map((card) => [card.title, card]));
      const api = byTitle.get("Build the API")!;
      const ui = byTitle.get("Build the UI")!;
      const test = byTitle.get("Test it")!;
      assert.strictEqual(test.column, "todo");
      assert.strictEqual(test.role, "tester");
      assert.deepStrictEqual(test.dependsOn.toSorted(), [api.id, ui.id].toSorted());

      // The API waiting on the UI would close a loop through the UI's own dependency.
      const loop = yield* Effect.flip(board.updateCard({ id: api.id, dependsOn: [ui.id] }));
      assert.include(loop.message, "loop");
      const loopedPlan = yield* Effect.flip(
        board.plan({
          projectId: project,
          createdBy: "agent",
          tasks: [
            { key: "a", title: "A", dependsOn: ["b"] },
            { key: "b", title: "B", dependsOn: ["a"] },
          ],
        }),
      );
      assert.include(loopedPlan.message, "loop");

      // Deleting a card frees the cards that waited on it.
      yield* board.deleteCard(api.id);
      const left = (yield* board.list(project)).cards;
      assert.deepStrictEqual(left.find((card) => card.id === ui.id)?.dependsOn, []);
      assert.deepStrictEqual(left.find((card) => card.id === test.id)?.dependsOn, [ui.id]);
    }),
  );

  it.effect("autopilot starts only ready cards and forgets failures once a card is reworked", () =>
    Effect.gen(function* () {
      const board = yield* Board.BoardService;
      const project = ProjectId.make("project-autopilot");
      assert.deepStrictEqual((yield* board.list(project)).autopilot, {
        enabled: false,
        maxRunning: 1,
      });
      yield* board.setAutopilot({ projectId: project, enabled: true, maxRunning: 2 });
      assert.deepStrictEqual((yield* board.list(project)).autopilot, {
        enabled: true,
        maxRunning: 2,
      });
      assert.deepStrictEqual(yield* board.autopilotProjects, [project]);

      const cards = yield* board.plan({
        projectId: project,
        createdBy: "agent",
        tasks: [
          { key: "api", title: "Build the API", role: "builder" },
          { key: "ui", title: "Build the UI", role: "builder", dependsOn: ["api"] },
          { key: "note", title: "Someday" },
        ],
      });
      const api = cards.find((card) => card.title === "Build the API")!;
      assert.deepStrictEqual(
        readyForAutopilot(cards).map((card) => card.title),
        ["Build the API"],
      );

      // Two failures stop autopilot from retrying; rewriting the card lets it start again.
      const failed = yield* board.updateCard({
        id: api.id,
        autopilot: { attempts: 2, note: "Tests failed." },
      });
      assert.deepStrictEqual(failed.autopilot, { attempts: 2, note: "Tests failed." });
      assert.deepStrictEqual(readyForAutopilot([failed]), []);
      const moved = yield* board.updateCard({ id: api.id, column: "todo" });
      assert.strictEqual(moved.autopilot?.attempts, 2);
      const reworked = yield* board.updateCard({ id: api.id, body: "Smaller scope." });
      assert.strictEqual(reworked.autopilot, null);
      assert.deepStrictEqual(readyForAutopilot([reworked]), [reworked]);

      assert.deepStrictEqual(autopilotOutcome(null), { failed: "Its thread was deleted." });
      assert.strictEqual(autopilotOutcome({ status: "running", latestRunId: "run-1" }), "running");
      assert.strictEqual(autopilotOutcome({ status: "idle", latestRunId: null }), "running");
      assert.strictEqual(
        autopilotOutcome({ status: "completed", latestRunId: "run-1" }),
        "succeeded",
      );
      assert.deepStrictEqual(
        autopilotOutcome({ status: "failed", latestRunId: "run-1", lastError: "Out of credits." }),
        { failed: "Out of credits." },
      );
    }),
  );
});
