import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { BoardColumn, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { boardPromptForCard } from "@t3tools/shared/boardPrompt";
import { msg, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { cn } from "~/lib/utils";
import type { TeamAgentStatus, TeamCard, TeamClient } from "~/team/teamClient";
import { teamActions, useTeamBoard } from "~/team/teamState";

import { positionBefore } from "./board.logic";
import { BoardColumns, type BoardItem, type BoardItemActions } from "./BoardColumns";
import { ThreadStatusLink } from "./ThreadStatusLink";

const AGENT_STATUS_LABELS: Record<TeamAgentStatus | "claimed", string> = {
  working: msg("Working"),
  waiting: msg("Waiting"),
  failed: msg("Failed"),
  done: msg("Done"),
  claimed: msg("Claimed"),
};

const AGENT_STATUS_DOTS: Record<TeamAgentStatus | "claimed", string> = {
  working: "bg-sky-500 dark:bg-sky-300/80",
  waiting: "bg-amber-500 dark:bg-amber-300/90",
  failed: "bg-red-500 dark:bg-red-300/90",
  done: "bg-emerald-500 dark:bg-emerald-300/90",
  claimed: "bg-muted-foreground",
};

export function TeamBoard({
  session,
  teamId,
  repoKey,
  environmentId,
  projectId,
  capture,
}: {
  readonly session: { readonly api: TeamClient; readonly userId: string };
  readonly teamId: string;
  readonly repoKey: string;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly capture: boolean;
}) {
  const gt = useGT();
  const board = useTeamBoard(session.api, teamId, repoKey);
  const newThread = useNewThreadHandler();
  const [error, setError] = useState<string | null>(null);
  const { api, userId } = session;

  const run = (work: Promise<TeamCard | void>) => {
    void work.then(
      (card) => {
        if (card) board.apply(card);
        setError(null);
      },
      (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)),
    );
  };

  if (board.status !== "ready") {
    return (
      <p className="p-6 text-muted-foreground text-sm">
        {board.status === "error"
          ? gt`Could not load the team board: ${{ reason: board.error ?? "" }}`
          : gt`Loading team board…`}
      </p>
    );
  }

  const threadPrefix = `${environmentId}/`;
  const byId = new Map(board.cards.map((card) => [card.id, card]));
  const items: BoardItem[] = board.cards.map((card) => ({
    id: card.id,
    column: card.board_column,
    title: card.title,
    body: card.body,
    issue: card.issue,
    byAgent: false,
    linked: card.claimed_by === userId && card.claimed_thread?.startsWith(threadPrefix) === true,
    claimed: card.claimed_by !== null,
    claimedByMe: card.claimed_by === userId,
    role: null,
    dependsOn: [],
    waitingOn: [],
    autopilotNote: null,
  }));
  const positionIn = (column: BoardColumn, beforeId: string | null, movingId: string | null) =>
    positionBefore(
      board.cards.filter((card) => card.board_column === column && card.id !== movingId),
      beforeId,
    );

  const sendToChat = async (card: TeamCard) => {
    const started = await newThread(scopeProjectRef(environmentId, projectId), {
      prompt: boardPromptForCard(card),
    });
    if (started === null) return;
    run(
      teamActions.updateCard(api, card.id, {
        board_column: "in_progress",
        position: positionIn("in_progress", null, card.id),
        claimed_by: userId,
        claimed_thread: `${environmentId}/${started.threadId}`,
        agent_status: null,
      }),
    );
  };

  const actions: BoardItemActions = {
    canEdit: true,
    move: (id, column, beforeId) =>
      run(
        teamActions.updateCard(api, id, {
          board_column: column,
          position: positionIn(column, beforeId, id),
        }),
      ),
    sendToChat: (item) => {
      const card = byId.get(item.id);
      if (card) void sendToChat(card);
    },
    edit: (id, { title, body }) => run(teamActions.updateCard(api, id, { title, body })),
    dependencyOptions: null,
    unlink: (id) =>
      run(teamActions.updateCard(api, id, { claimed_thread: null, agent_status: null })),
    remove: (id) => run(teamActions.deleteCard(api, id)),
    claim: (id) => run(teamActions.updateCard(api, id, { claimed_by: userId })),
    release: (id) => run(teamActions.updateCard(api, id, { claimed_by: null })),
    renderStatus: (item) => {
      const card = byId.get(item.id);
      if (!card) return null;
      const localThread =
        item.linked && card.claimed_thread ? card.claimed_thread.slice(threadPrefix.length) : null;
      return localThread ? (
        <MyAgentStatus environmentId={environmentId} threadId={localThread} />
      ) : (
        <TeammateStatus card={card} />
      );
    },
  };

  return (
    <>
      {error ? (
        <p role="alert" className="shrink-0 px-4 pt-3 text-destructive-foreground text-xs">
          {error}
        </p>
      ) : null}
      <BoardColumns
        items={items}
        actions={actions}
        onCapture={(title) =>
          run(
            teamActions.createCard(api, {
              teamId,
              repoKey,
              column: "ideas",
              title,
              position: positionIn("ideas", null, null),
            }),
          )
        }
        autoFocusCapture={capture}
      />
    </>
  );
}

function TeammateStatus({ card }: { readonly card: TeamCard }) {
  const m = useMessages();
  const gt = useGT();
  const status = card.agent_status ?? "claimed";
  return (
    <span className="inline-flex max-w-40 items-center gap-1.5 truncate">
      <span className={cn("size-1.5 shrink-0 rounded-full", AGENT_STATUS_DOTS[status])} />
      <span className="truncate">
        {`${card.claimed_name ?? gt`A teammate`} · ${m(AGENT_STATUS_LABELS[status])}`}
      </span>
    </span>
  );
}

function MyAgentStatus({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
}) {
  const gt = useGT();
  return <ThreadStatusLink environmentId={environmentId} threadId={threadId} prefix={gt`You`} />;
}
