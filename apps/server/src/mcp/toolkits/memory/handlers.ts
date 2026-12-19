import {
  MemoryCreateEntryInput,
  type MemoryError,
  MemoryUpdateEntryInput,
  OrchestratorMcpFailure,
  type ProjectId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Memory from "../../../memory/MemoryService.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { MemoryToolkit } from "./tools.ts";

/** A listing without a query names every entry; this keeps it to a readable table of contents. */
const MAX_LISTED_TITLES = 100;

const toFailure = (error: MemoryError) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message: error.message });

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const linkedCallers = { refused: "change this environment's project memory" } as const;

/** The named project, or the calling thread's. */
const resolveProject = Effect.fn("MemoryToolkit.resolveProject")(function* (
  requested: ProjectId | undefined,
) {
  if (requested !== undefined) return requested;
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const engine = yield* Orchestrator.OrchestratorV2;
  const shell =
    scope.thread === undefined
      ? null
      : yield* engine.getThreadShell(scope.thread.threadId).pipe(Effect.orElseSucceed(() => null));
  if (shell == null) {
    return yield* invalid("Pass projectId: this call does not come from a project's thread.");
  }
  return shell.projectId;
});

const decodeCreate = Schema.decodeUnknownEffect(MemoryCreateEntryInput);
const decodeUpdate = Schema.decodeUnknownEffect(MemoryUpdateEntryInput);
const shapeError = () =>
  invalid("The title must be 1–200 characters, the body 1–4,000, with at most 8 tags.");

export const layer = McpToolAccess.toLayer(MemoryToolkit, {
  t3_memory_search: McpToolAccess.reads(({ query, kind, projectId }) =>
    Effect.gen(function* () {
      const memory = yield* Memory.MemoryService;
      const project = yield* resolveProject(projectId);
      if (query === undefined || query.trim() === "") {
        const { entries } = yield* memory.list(project).pipe(Effect.mapError(toFailure));
        return {
          entries: entries
            .filter((entry) => kind === undefined || entry.kind === kind)
            .slice(0, MAX_LISTED_TITLES)
            .map(({ id, kind, title, tags, updatedAt }) => ({ id, kind, title, tags, updatedAt })),
        };
      }
      const entries = yield* memory
        .search({ projectId: project, query, kind })
        .pipe(Effect.mapError(toFailure));
      return {
        entries: entries.map(({ id, kind, title, tags, body, updatedAt }) => ({
          id,
          kind,
          title,
          tags,
          body,
          updatedAt,
        })),
      };
    }),
  ),
  t3_memory_write: McpToolAccess.writes(
    ({ id, kind, title, body, tags, projectId }) =>
      Effect.gen(function* () {
        const memory = yield* Memory.MemoryService;
        if (id !== undefined) {
          const input = yield* decodeUpdate({
            id,
            kind,
            title,
            body,
            ...(tags === undefined ? {} : { tags }),
          }).pipe(Effect.mapError(shapeError));
          return { entry: yield* memory.updateEntry(input).pipe(Effect.mapError(toFailure)) };
        }
        const input = yield* decodeCreate({
          projectId: yield* resolveProject(projectId),
          kind,
          title,
          body,
          ...(tags === undefined ? {} : { tags }),
        }).pipe(Effect.mapError(shapeError));
        const entry = yield* memory
          .createEntry({ ...input, createdBy: "agent" })
          .pipe(Effect.mapError(toFailure));
        return { entry };
      }),
    { linkedCallers },
  ),
});
