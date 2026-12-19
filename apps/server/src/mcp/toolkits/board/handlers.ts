import {
  type BoardError,
  BoardCreateCardInput,
  BoardPlanInput,
  BoardUpdateCardInput,
  OrchestratorMcpFailure,
  type ProjectId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Board from "../../../board/BoardService.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { BoardToolkit } from "./tools.ts";

const toFailure = (error: BoardError) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message: error.message });

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const linkedCallers = { refused: "change this environment's project boards" } as const;

/** The named project, or the calling thread's. */
const resolveProject = Effect.fn("BoardToolkit.resolveProject")(function* (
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

const decodeCreate = Schema.decodeUnknownEffect(BoardCreateCardInput);
const decodeUpdate = Schema.decodeUnknownEffect(BoardUpdateCardInput);
const decodePlan = Schema.decodeUnknownEffect(BoardPlanInput);

export const layer = McpToolAccess.toLayer(BoardToolkit, {
  t3_board_list: McpToolAccess.reads(({ projectId }) =>
    Effect.gen(function* () {
      const board = yield* Board.BoardService;
      return yield* board.list(yield* resolveProject(projectId)).pipe(Effect.mapError(toFailure));
    }),
  ),
  t3_board_add_card: McpToolAccess.writes(
    ({ title, body, column, role, dependsOn, projectId }) =>
      Effect.gen(function* () {
        const board = yield* Board.BoardService;
        const input = yield* decodeCreate({
          projectId: yield* resolveProject(projectId),
          title,
          ...(body === undefined ? {} : { body }),
          ...(column === undefined ? {} : { column }),
          ...(role === undefined ? {} : { role }),
          ...(dependsOn === undefined ? {} : { dependsOn }),
        }).pipe(
          Effect.mapError(() =>
            invalid("The title must be 1–200 characters, with at most 20 dependencies."),
          ),
        );
        const card = yield* board
          .createCard({ ...input, createdBy: "agent" })
          .pipe(Effect.mapError(toFailure));
        return { card };
      }),
    { linkedCallers },
  ),
  t3_board_update_card: McpToolAccess.writes(
    (params) =>
      Effect.gen(function* () {
        const board = yield* Board.BoardService;
        const input = yield* decodeUpdate(params).pipe(
          Effect.mapError(() =>
            invalid("A title must be 1–200 characters, with at most 20 dependencies."),
          ),
        );
        const card = yield* board.updateCard(input).pipe(Effect.mapError(toFailure));
        return { card };
      }),
    { linkedCallers },
  ),
  t3_board_plan: McpToolAccess.writes(
    ({ tasks, projectId }) =>
      Effect.gen(function* () {
        const board = yield* Board.BoardService;
        const input = yield* decodePlan({
          projectId: yield* resolveProject(projectId),
          tasks,
        }).pipe(
          Effect.mapError(() =>
            invalid(
              "Give 1–30 tasks, each with a key of at most 40 characters and a title of 1–200.",
            ),
          ),
        );
        const cards = yield* board
          .plan({ ...input, createdBy: "agent" })
          .pipe(Effect.mapError(toFailure));
        return { cards };
      }),
    { linkedCallers },
  ),
});
