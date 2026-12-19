import {
  BoardCard,
  BoardCardId,
  BoardColumn,
  BoardRole,
  OrchestratorMcpFailure,
  ProjectId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";
import * as Board from "../../../board/BoardService.ts";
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
    Board.BoardService,
  ],
};

const projectParameter = Schema.optionalKey(
  ProjectId.annotate({ description: "The board's project. Defaults to this thread's project." }),
);

const columnParameter = BoardColumn.annotate({
  description:
    "`ideas` for something to consider later, `todo` for agreed work, `in_progress` while an agent works on it, `review` when it is ready for the user to check, `done` once the user accepts it.",
});

const roleParameter = Schema.optionalKey(
  Schema.NullOr(
    BoardRole.annotate({
      description: "Who should take the card.",
    }),
  ),
);

const dependsOnParameter = Schema.optionalKey(
  Schema.Array(BoardCardId).annotate({
    description: "Cards that must be done first. Replaces the list.",
  }),
);

const BoardListTool = Tool.make("t3_board_list", {
  ...shared,
  description:
    "List the cards on a project's board (ideas and to-dos the user tracks), with their ids, columns, roles, dependencies and linked threads. A card is ready when every card in its `dependsOn` is done.",
  parameters: Schema.Struct({ projectId: projectParameter }),
  success: Schema.Struct({ cards: Schema.Array(BoardCard) }),
})
  .annotate(Tool.Title, "List board cards")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const BoardAddCardTool = Tool.make("t3_board_add_card", {
  ...shared,
  description:
    "Save an idea or to-do on the project's board so the user can pick it up later. Use it when the user asks you to note something for later, or for follow-up work you found but are not doing now. The title says what to do; the body holds the context a later agent needs.",
  parameters: Schema.Struct({
    title: Schema.String.annotate({
      description: "Short, says what to do. At most 200 characters.",
    }),
    body: Schema.optionalKey(Schema.String.annotate({ description: "Context and details." })),
    column: Schema.optionalKey(columnParameter),
    role: roleParameter,
    dependsOn: dependsOnParameter,
    projectId: projectParameter,
  }),
  success: Schema.Struct({ card: BoardCard }),
})
  .annotate(Tool.Title, "Add board card")
  .annotate(Tool.Destructive, false);

const BoardUpdateCardTool = Tool.make("t3_board_update_card", {
  ...shared,
  description:
    "Move or edit a board card. When this thread works on a card, move it to `in_progress` when you start and to `review` when the work is ready for the user. Move it to `done` only when the user says so.",
  parameters: Schema.Struct({
    id: BoardCardId,
    column: Schema.optionalKey(columnParameter),
    title: Schema.optionalKey(Schema.String),
    body: Schema.optionalKey(Schema.String),
    role: roleParameter,
    dependsOn: dependsOnParameter,
  }),
  success: Schema.Struct({ card: BoardCard }),
})
  .annotate(Tool.Title, "Update board card")
  .annotate(Tool.Destructive, false);

const BoardPlanTool = Tool.make("t3_board_plan", {
  ...shared,
  description:
    "Break larger work into To do cards on the project's board, in one call, when the user asks you to plan work that several threads will do. Give each task a short `key`; `dependsOn` lists keys (or existing card ids) that must be done first. Roles: `planner` breaks work down, `builder` makes the change, `reviewer` checks another's change, `tester` proves it works.",
  parameters: Schema.Struct({
    tasks: Schema.Array(
      Schema.Struct({
        key: Schema.String,
        title: Schema.String,
        body: Schema.optionalKey(
          Schema.String.annotate({ description: "What a later agent needs to do it alone." }),
        ),
        role: roleParameter,
        dependsOn: Schema.optionalKey(Schema.Array(Schema.String)),
      }),
    ),
    projectId: projectParameter,
  }),
  success: Schema.Struct({ cards: Schema.Array(BoardCard) }),
})
  .annotate(Tool.Title, "Plan work on the board")
  .annotate(Tool.Destructive, false);

export const BoardToolkit = Toolkit.make(
  BoardListTool,
  BoardAddCardTool,
  BoardUpdateCardTool,
  BoardPlanTool,
);
