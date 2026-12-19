import { assert, it } from "@effect/vitest";
import { ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";

import * as Sqlite from "../persistence/Sqlite.ts";
import * as Memory from "./MemoryService.ts";

const layer = Memory.layer.pipe(
  Layer.provideMerge(Layer.merge(Sqlite.layerMemory, NodeCrypto.layerSecureRandom)),
);

it.layer(layer)("MemoryService", (it) => {
  it.effect("finds entries by title and tags before body text, within one project", () =>
    Effect.gen(function* () {
      const memory = yield* Memory.MemoryService;
      const projectId = ProjectId.make("project-1");
      const save = (title: string, body: string, tags: ReadonlyArray<string> = []) =>
        memory.createEntry({
          projectId,
          kind: "architecture",
          title,
          body,
          tags,
          createdBy: "agent",
        });
      yield* save("Board storage", "Cards live in SQLite; sessions are unrelated.");
      const auth = yield* save("Auth sessions", "Refresh happens in the relay.", ["Login"]);
      yield* memory.createEntry({
        projectId: ProjectId.make("project-2"),
        kind: "bug",
        title: "Auth sessions elsewhere",
        body: "Another project's entry.",
        createdBy: "user",
      });

      const found = yield* memory.search({ projectId, query: "session login" });
      assert.deepStrictEqual(
        found.map((entry) => entry.title),
        ["Auth sessions", "Board storage"],
      );
      assert.deepStrictEqual(found[0]?.tags, ["login"]);
      assert.deepStrictEqual(yield* memory.search({ projectId, query: "kubernetes" }), []);

      const updated = yield* memory.updateEntry({ id: auth.id, kind: "decision" });
      assert.strictEqual(updated.kind, "decision");
      assert.strictEqual(updated.body, "Refresh happens in the relay.");
      yield* memory.deleteEntry(auth.id);
      assert.strictEqual((yield* memory.list(projectId)).entries.length, 1);
    }),
  );
});
