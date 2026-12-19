import {
  BOARD_AUTOPILOT_MAX_ATTEMPTS,
  type BoardAutopilotSettings,
  type BoardCard,
  BoardError,
  type BoardSetAutopilotInput,
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  MessageId,
  type ModelSelection,
  type OrchestrationV2ShellThreadStatus,
  type ProjectId,
} from "@t3tools/contracts";
import { boardPromptForCard } from "@t3tools/shared/boardPrompt";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { BoardService } from "./BoardService.ts";

/** How often running cards' threads are checked; a board change also checks at once. */
const POLL_INTERVAL = Duration.seconds(15);
const NO_MODEL =
  "Autopilot needs a model chosen for this project: pick one under Settings, Projects, Model.";

type Outcome = "running" | "succeeded" | { readonly failed: string };

const ACTIVE_STATUSES: ReadonlySet<OrchestrationV2ShellThreadStatus> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

/** Where an autopilot thread has got to, from its shell; a thread that is gone has failed. */
export function autopilotOutcome(
  shell: {
    readonly status: OrchestrationV2ShellThreadStatus;
    readonly latestRunId: string | null;
    readonly lastError?: string | null | undefined;
  } | null,
): Outcome {
  if (shell === null) return { failed: "Its thread was deleted." };
  if (ACTIVE_STATUSES.has(shell.status)) return "running";
  if (shell.status === "completed") return "succeeded";
  // A launch is idle until its first run is recorded.
  if (shell.status === "idle") return shell.latestRunId === null ? "running" : "succeeded";
  return { failed: shell.lastError ?? `Its run ended as ${shell.status.replace("_", " ")}.` };
}

/** Cards autopilot may start now: role set, not started, nothing left to wait on, not given up. */
export function readyForAutopilot(cards: ReadonlyArray<BoardCard>): ReadonlyArray<BoardCard> {
  const done = new Set(cards.filter((card) => card.column === "done").map((card) => card.id));
  return cards.filter(
    (card) =>
      card.column === "todo" &&
      card.role !== null &&
      card.threadId === null &&
      (card.autopilot?.attempts ?? 0) < BOARD_AUTOPILOT_MAX_ATTEMPTS &&
      card.dependsOn.every((id) => done.has(id)),
  );
}

const isRunningAutopilotCard = (card: BoardCard) =>
  card.column === "in_progress" && card.threadId !== null && card.autopilot != null;

export class BoardAutopilot extends Context.Service<
  BoardAutopilot,
  {
    /** Turning autopilot on needs a default model, since nobody is there to pick one. */
    readonly setSettings: (
      input: BoardSetAutopilotInput,
    ) => Effect.Effect<BoardAutopilotSettings, BoardError>;
  }
>()("t3/board/BoardAutopilot") {}

const make = Effect.gen(function* () {
  const board = yield* BoardService;
  const threadLaunch = yield* ThreadLaunchService.ThreadLaunchService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  // One pass at a time, so two triggers never start the same card twice.
  const passes = yield* Semaphore.make(1);

  const defaultModel = Effect.fn("BoardAutopilot.defaultModel")(function* (projectId: ProjectId) {
    const project = yield* projects.getById(projectId).pipe(Effect.orElseSucceed(Option.none));
    if (Option.isNone(project)) return null;
    const settings = yield* serverSettings.getSettings.pipe(Effect.orElseSucceed(() => null));
    if (settings === null) return null;
    return resolveProjectSettings(settings, projectId, project.value).settings
      .defaultModelSelection as ModelSelection | null;
  });

  const launch = Effect.fn("BoardAutopilot.launch")(function* (input: {
    readonly projectId: ProjectId;
    readonly key: string;
    readonly title: string;
    readonly prompt: string;
    readonly model: ModelSelection;
  }) {
    // Keyed by the card's last change, so a pass that died after launching replays that launch.
    const launched = yield* threadLaunch.launch({
      commandId: CommandId.make(`board-autopilot:${input.key}`),
      projectId: input.projectId,
      title: input.title.slice(0, 120),
      titleRenamed: true,
      modelSelection: input.model,
      runtimeMode: DEFAULT_RUNTIME_MODE,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      // Cards run in the project folder, so a dependent card sees the work it waited on.
      workspaceStrategy: { type: "root" },
      initialMessage: {
        messageId: MessageId.make(`board-autopilot:${input.key}`),
        text: input.prompt,
        attachments: [],
      },
      createdBy: "system",
      creationSource: "server",
    });
    return launched.threadId;
  });

  const errorText = (error: unknown) =>
    error instanceof Error && error.message !== "" ? error.message : "The thread did not start.";

  const replan = (card: BoardCard, reason: string, model: ModelSelection) =>
    launch({
      projectId: card.projectId,
      key: `${card.id}:replan:${card.updatedAt}`,
      title: `Replan: ${card.title}`,
      model,
      prompt: [
        `Board card ${card.id} ("${card.title}") failed ${BOARD_AUTOPILOT_MAX_ATTEMPTS} times, so autopilot stopped retrying it.`,
        `Last error: ${reason}`,
        "",
        "Your role: planner. Read the card and the work so far, then either rewrite the card with t3_board_update_card so it can succeed, or split it into smaller tasks with t3_board_plan and delete it with t3_board_delete_card. Editing the card lets autopilot try it again. Do not implement the work yourself.",
      ].join("\n"),
    });

  const pass = Effect.fn("BoardAutopilot.pass")(function* (projectId: ProjectId) {
    const { cards, autopilot } = yield* board.list(projectId);
    let running = 0;
    for (const card of cards.filter(isRunningAutopilotCard)) {
      const shell = yield* threads
        .getThreadShell(card.threadId!)
        .pipe(Effect.orElseSucceed(() => undefined));
      // An unreadable thread is checked again next pass rather than failed.
      if (shell === undefined) {
        running += 1;
        continue;
      }
      const outcome = autopilotOutcome(shell);
      if (outcome === "running") {
        running += 1;
        continue;
      }
      if (outcome === "succeeded") {
        yield* board.updateCard({ id: card.id, column: "review" });
        continue;
      }
      const attempts = (card.autopilot?.attempts ?? 0) + 1;
      const givenUp = attempts >= BOARD_AUTOPILOT_MAX_ATTEMPTS;
      yield* board.updateCard({
        id: card.id,
        column: "todo",
        threadId: null,
        autopilot: { attempts, note: outcome.failed },
      });
      if (givenUp) {
        const model = yield* defaultModel(projectId);
        if (model !== null) {
          yield* replan(card, outcome.failed, model).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Board autopilot could not start a replan", { cause }),
            ),
          );
        }
      }
    }
    if (!autopilot?.enabled) return;
    const ready = readyForAutopilot(cards).slice(0, Math.max(0, autopilot.maxRunning - running));
    if (ready.length === 0) return;
    const model = yield* defaultModel(projectId);
    for (const card of ready) {
      const attempts = card.autopilot?.attempts ?? 0;
      if (model === null) {
        if (card.autopilot?.note !== NO_MODEL) {
          yield* board.updateCard({ id: card.id, autopilot: { attempts, note: NO_MODEL } });
        }
        continue;
      }
      const started = yield* launch({
        projectId,
        key: `${card.id}:${card.updatedAt}`,
        title: card.title,
        model,
        prompt: boardPromptForCard({ ...card, localCardId: card.id }),
      }).pipe(Effect.result);
      if (started._tag === "Success") {
        yield* board.updateCard({
          id: card.id,
          column: "in_progress",
          threadId: started.success,
          autopilot: { attempts, note: null },
        });
      } else {
        yield* board.updateCard({
          id: card.id,
          autopilot: { attempts: attempts + 1, note: errorText(started.failure) },
        });
      }
    }
  });

  const runPass = (projectId: ProjectId) =>
    passes
      .withPermits(1)(pass(projectId))
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Board autopilot pass failed", { projectId, cause }),
        ),
      );

  const pollAll = board.autopilotProjects.pipe(
    Effect.flatMap((ids) => Effect.forEach(ids, runPass, { discard: true })),
    Effect.catchCause((cause) => Effect.logWarning("Board autopilot poll failed", { cause })),
  );

  yield* board.changedProjects.pipe(Stream.runForEach(runPass), Effect.forkScoped);
  yield* pollAll.pipe(Effect.repeat(Schedule.spaced(POLL_INTERVAL)), Effect.forkScoped);

  const setSettings: BoardAutopilot["Service"]["setSettings"] = Effect.fn(
    "BoardAutopilot.setSettings",
  )(function* (input) {
    if (input.enabled && (yield* defaultModel(input.projectId)) === null) {
      return yield* new BoardError({ message: NO_MODEL });
    }
    return yield* board.setAutopilot(input);
  });

  return BoardAutopilot.of({ setSettings });
});

export const layer = Layer.effect(BoardAutopilot, make);
