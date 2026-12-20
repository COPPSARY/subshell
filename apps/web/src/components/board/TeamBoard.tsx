import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { BoardColumn, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { boardPromptForCard } from "@t3tools/shared/boardPrompt";
import { useNavigate } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import { ActivityIcon, UserPlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { TeamActivityFeed } from "~/components/team/TeamActivityFeed";
import { memberName, memberPresence } from "~/components/team/team.logic";
import { PresenceDot, PresencePill } from "~/components/team/TeamPresence";
import { Button } from "~/components/ui/button";
import { Toggle } from "~/components/ui/toggle";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import type { Team, TeamAgentStatus, TeamCard, TeamClient, TeamMember } from "~/team/teamClient";
import { teamActions, useTeamActivity, useTeamBoard } from "~/team/teamState";

import { positionBefore } from "./board.logic";
import { BoardCardPanel } from "./BoardCardPanel";
import { BoardColumns, type BoardItem, type BoardItemActions } from "./BoardColumns";
import type { BoardHeader } from "./BoardPage";
import { PersonAvatar } from "./boardPresentation";
import { ThreadStatusLink } from "./ThreadStatusLink";

const AGENT_STATUS_LABELS: Record<TeamAgentStatus | "claimed", string> = {
  working: msg("Working"),
  waiting: msg("Needs input"),
  failed: msg("Failed"),
  done: msg("Done"),
  claimed: msg("Not started"),
};

export function TeamBoard({
  header,
  session,
  team,
  members,
  repoKey,
  environmentId,
  projectId,
  capture,
}: {
  readonly header: BoardHeader;
  readonly session: { readonly api: TeamClient; readonly userId: string };
  readonly team: Team;
  readonly members: ReadonlyArray<TeamMember>;
  readonly repoKey: string;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly capture: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const board = useTeamBoard(session.api, team.id, repoKey);
  const activity = useTeamActivity(session.api, team.id);
  const newThread = useNewThreadHandler();
  const [error, setError] = useState<string | null>(null);
  const [showActivity, setShowActivity] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const { api, userId } = session;
  const byUser = new Map(members.map((member) => [member.user_id, member]));

  const trailing = (
    <>
      <span className="flex items-center -space-x-1.5" aria-label={gt`Team members`}>
        {members.slice(0, 6).map((member) => (
          <Tooltip key={member.user_id}>
            <TooltipTrigger render={<span className="rounded-full ring-2 ring-background" />}>
              <PersonAvatar name={memberName(member)} avatarUrl={member.avatar_url} size="md" />
            </TooltipTrigger>
            <TooltipPopup>{memberName(member)}</TooltipPopup>
          </Tooltip>
        ))}
      </span>
      <Button
        size="compact"
        variant="outline"
        onClick={() => void navigate({ to: "/team", search: { team: team.id } })}
      >
        <UserPlusIcon />
        <T>Invite</T>
      </Button>
      <Toggle
        size="compact"
        variant="outline"
        pressed={showActivity}
        onPressedChange={setShowActivity}
        aria-label={gt`Show activity`}
      >
        <ActivityIcon />
        <T>Activity</T>
      </Toggle>
    </>
  );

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
      <>
        {header(trailing)}
        <p className="p-6 text-muted-foreground text-sm">
          {board.status === "error"
            ? gt`Could not load the team board: ${{ reason: board.error ?? "" }}`
            : gt`Loading team board…`}
        </p>
      </>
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
    autopilotFailures: 0,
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
    create: (column, title) =>
      run(
        teamActions.createCard(api, {
          teamId: team.id,
          repoKey,
          column,
          title,
          position: positionIn(column, null, null),
        }),
      ),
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
      const owner = card.claimed_by ? byUser.get(card.claimed_by) : undefined;
      const name = owner ? memberName(owner) : (card.claimed_name ?? gt`A teammate`);
      const localThread =
        item.linked && card.claimed_thread ? card.claimed_thread.slice(threadPrefix.length) : null;
      return (
        <span className="flex min-w-0 items-center gap-1.5">
          <PersonAvatar name={name} avatarUrl={owner?.avatar_url ?? null} />
          {localThread ? (
            <ThreadStatusLink
              environmentId={environmentId}
              threadId={localThread}
              prefix={gt`You`}
            />
          ) : (
            <TeammateStatus name={card.claimed_by === userId ? gt`You` : name} card={card} />
          )}
        </span>
      );
    },
  };

  const presence = memberPresence(members, board.cards).toSorted(
    (a, b) => Number(b.member.user_id === userId) - Number(a.member.user_id === userId),
  );
  const feed = activity.events.filter(
    (event) => event.repo_key === null || event.repo_key === repoKey,
  );

  return (
    <>
      {header(trailing)}
      <div className="flex shrink-0 items-center gap-2 overflow-x-auto px-4 pt-3">
        {presence.map((entry) => (
          <PresencePill
            key={entry.member.user_id}
            presence={entry}
            isMe={entry.member.user_id === userId}
          />
        ))}
      </div>
      {error ? (
        <p role="alert" className="shrink-0 px-4 pt-2 text-destructive-foreground text-xs">
          {error}
        </p>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <BoardColumns
            items={items}
            actions={actions}
            onOpen={setOpenId}
            autoFocusCapture={capture}
          />
        </div>
        <BoardCardPanel
          item={items.find((item) => item.id === openId) ?? null}
          actions={actions}
          onClose={() => setOpenId(null)}
        />
        {showActivity && openId === null ? (
          <aside
            aria-label={gt`Team activity`}
            className="flex w-80 shrink-0 flex-col border-s bg-background"
          >
            <div className="flex h-10 shrink-0 items-center gap-2 ps-4 pe-1.5 font-medium text-sm">
              <T>Activity</T>
              <div className="flex-1" />
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Hide activity`}
                onClick={() => setShowActivity(false)}
              >
                <XIcon />
              </Button>
            </div>
            <TeamActivityFeed
              events={feed}
              loading={activity.status === "loading"}
              members={members}
              userId={userId}
              showBoard={false}
            />
          </aside>
        ) : null}
      </div>
    </>
  );
}

function TeammateStatus({ name, card }: { readonly name: string; readonly card: TeamCard }) {
  const m = useMessages();
  const status = card.agent_status ?? "claimed";
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <span className="truncate">
        <span className="font-medium text-foreground">{name}</span>
        {` · ${m(AGENT_STATUS_LABELS[status])}`}
      </span>
      <PresenceDot status={status} />
    </span>
  );
}
