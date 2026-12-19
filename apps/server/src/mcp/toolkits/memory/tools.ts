import {
  MemoryEntry,
  MemoryEntryId,
  MemoryKind,
  OrchestratorMcpFailure,
  ProjectId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";
import * as Memory from "../../../memory/MemoryService.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    Orchestrator.OrchestratorV2,
    ThreadManagementService.ThreadManagementService,
    Memory.MemoryService,
  ],
};

const projectParameter = Schema.optionalKey(
  ProjectId.annotate({ description: "The project. Defaults to this thread's project." }),
);

const kindParameter = MemoryKind.annotate({
  description: "`decision` is a choice and why; `bug` a known problem and its workaround.",
});

const MemorySearchResult = Schema.Struct({
  entries: Schema.Array(
    Schema.Struct({
      id: MemoryEntryId,
      kind: MemoryKind,
      title: Schema.String,
      tags: Schema.Array(Schema.String),
      body: Schema.optionalKey(Schema.String),
      updatedAt: Schema.String,
    }),
  ),
});

const MemorySearchTool = Tool.make("t3_memory_search", {
  ...shared,
  description:
    "Look up what is already known about this project before exploring the repository for it: architecture, schemas, APIs, conventions, past decisions and their reasons, and known bugs, written by people and earlier agents. Returns the best matches in full; with no query, lists every entry's title.",
  parameters: Schema.Struct({
    query: Schema.optionalKey(Schema.String),
    kind: Schema.optionalKey(kindParameter),
    projectId: projectParameter,
  }),
  success: MemorySearchResult,
})
  .annotate(Tool.Title, "Search project memory")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const MemoryWriteTool = Tool.make("t3_memory_write", {
  ...shared,
  description:
    "Save something about this project a later agent would otherwise have to rediscover: how a part works, a schema or API, a convention, a decision and why, or a bug and its workaround. Only what was hard to find or is not plain from the code. Search first; pass `id` to correct an entry rather than add a near-duplicate.",
  parameters: Schema.Struct({
    id: Schema.optionalKey(MemoryEntryId),
    kind: kindParameter,
    title: Schema.String,
    body: Schema.String.annotate({ description: "The fact, with file paths where useful." }),
    tags: Schema.optionalKey(Schema.Array(Schema.String)),
    projectId: projectParameter,
  }),
  success: Schema.Struct({ entry: MemoryEntry }),
})
  .annotate(Tool.Title, "Save to project memory")
  .annotate(Tool.Destructive, false);

export const MemoryToolkit = Toolkit.make(MemorySearchTool, MemoryWriteTool);
