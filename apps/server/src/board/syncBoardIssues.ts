import type { BoardSyncIssuesResult, ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as IssueService from "../issue/IssueService.ts";
import { BoardService } from "./BoardService.ts";

/** The most recently updated issues are the ones a sync reconciles; older ones stay as they are. */
const SYNC_LIMIT = 100;

/** Reads the project's recent issues from its tracker and reconciles the board with them. */
export const syncBoardIssues = Effect.fn("BoardService.syncIssuesFromTracker")(function* (
  projectId: ProjectId,
) {
  const issues = yield* IssueService.IssueService;
  const board = yield* BoardService;
  const listed = yield* issues
    .list({ state: "all", projectId, limit: SYNC_LIMIT })
    .pipe(Effect.result);
  if (listed._tag === "Failure") {
    const error = listed.failure;
    return {
      added: 0,
      moved: 0,
      unavailable:
        error._tag === "IssueOperationError"
          ? error.detail
          : `This project has no issue tracker it can read (${error.reason}).`,
    } satisfies BoardSyncIssuesResult;
  }
  const entries = listed.success.entries.filter((entry) => entry.projectId === projectId);
  const unavailable = listed.success.errors.find((error) => error.projectId === projectId)?.message;
  const synced = yield* board.syncIssues(projectId, entries);
  return {
    ...synced,
    ...(unavailable === undefined || entries.length > 0 ? {} : { unavailable }),
  } satisfies BoardSyncIssuesResult;
});
