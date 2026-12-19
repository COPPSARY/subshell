import { assert, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";

import * as Sqlite from "../persistence/Sqlite.ts";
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
});
