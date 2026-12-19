import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  BOARD_AUTOPILOT_MAX_ATTEMPTS,
  type BoardCard,
  type BoardCardId,
  type EnvironmentId,
  type ProjectId,
  repositoryGroupingKeyOf,
} from "@t3tools/contracts";
import { boardPromptForCard } from "@t3tools/shared/boardPrompt";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { KanbanIcon, NetworkIcon, UsersIcon } from "lucide-react";
import { useState } from "react";

import { AppRouteModal, AppRouteModalClose } from "~/components/AppRouteModal";
import { Button } from "~/components/ui/button";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useIssuesSupported } from "~/state/environments";
import { useProjects } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { useTeamSession, useTeams } from "~/team/teamState";

import { waitingOn } from "./board.logic";
import { BoardAutopilotControl } from "./BoardAutopilotControl";
import { BoardGraph } from "./BoardGraph";
import { BoardColumns, type BoardItem, type BoardItemActions } from "./BoardColumns";
import { TeamBoard } from "./TeamBoard";
import { ThreadStatusLink } from "./ThreadStatusLink";

const LOCAL_SOURCE = "local";

export function BoardPage() {
  const gt = useGT();
  const search = useSearch({ from: "/_chat/board" });
  const navigate = useNavigate({ from: "/board" });
  const session = useTeamSession();
  const teams = useTeams(session);
  const projects = useProjects().filter((project) => !project.archivedAt && !project.isScratch);
  const project =
    projects.find(
      (candidate) =>
        candidate.environmentId === search.environmentId && candidate.id === search.projectId,
    ) ?? projects[0];
  const team = teams.teams.find((candidate) => candidate.id === search.team) ?? null;
  const repoKey = project?.repositoryIdentity
    ? repositoryGroupingKeyOf(project.repositoryIdentity)
    : null;

  const selectProject = (key: string | null) => {
    const next = projects.find((candidate) => projectKey(candidate) === key);
    if (next === undefined) return;
    void navigate({
      search: (previous) => ({
        ...previous,
        environmentId: next.environmentId,
        projectId: next.id,
      }),
      replace: true,
    });
  };
  const selectSource = (source: string | null) => {
    if (source === null) return;
    void navigate({
      search: (previous) => {
        const { team: _team, ...rest } = previous;
        return source === LOCAL_SOURCE ? rest : { ...rest, team: source };
      },
      replace: true,
    });
  };

  return (
    <AppRouteModal label={gt`Board`}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 shrink-0 items-center gap-2 border-b ps-5 pe-2">
          <KanbanIcon className="size-4 text-muted-foreground" aria-hidden />
          <h1 className="font-medium text-sm">
            <T>Board</T>
          </h1>
          {project ? (
            <Select value={projectKey(project)} onValueChange={selectProject}>
              <SelectTrigger aria-label={gt`Board project`} className="w-48" size="xs">
                <SelectValue>{project.title}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {projects.map((candidate) => (
                  <SelectItem
                    key={projectKey(candidate)}
                    value={projectKey(candidate)}
                    label={candidate.title}
                  >
                    {candidate.title}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
          {session ? (
            <Select value={team?.id ?? LOCAL_SOURCE} onValueChange={selectSource}>
              <SelectTrigger aria-label={gt`Whose board`} className="w-44" size="xs">
                <SelectValue>{team ? team.name : gt`Only me`}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={LOCAL_SOURCE} label={gt`Only me`}>
                  <T>Only me</T>
                </SelectItem>
                {teams.teams.length > 0 ? <SelectSeparator /> : null}
                {teams.teams.map((candidate) => (
                  <SelectItem key={candidate.id} value={candidate.id} label={candidate.name}>
                    {candidate.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
          <div className="flex-1" />
          <Button
            size="compact"
            variant="ghost-muted"
            onClick={() => void navigate({ to: "/team" })}
          >
            <UsersIcon />
            <T>Teams</T>
          </Button>
          <AppRouteModalClose />
        </header>
        {!project ? (
          <p className="p-6 text-muted-foreground text-sm">
            <T>Add a project to start a board.</T>
          </p>
        ) : team && session ? (
          repoKey ? (
            <TeamBoard
              key={`${team.id}:${projectKey(project)}`}
              session={session}
              teamId={team.id}
              repoKey={repoKey}
              environmentId={project.environmentId}
              projectId={project.id}
              capture={search.capture === true}
            />
          ) : (
            <p className="p-6 text-muted-foreground text-sm">
              <T>
                This project has no Git remote, so it cannot share a board. Push it to GitHub or
                another host first.
              </T>
            </p>
          )
        ) : (
          <ProjectBoard
            key={projectKey(project)}
            environmentId={project.environmentId}
            projectId={project.id}
            capture={search.capture === true}
          />
        )}
      </div>
    </AppRouteModal>
  );
}

function projectKey(project: { environmentId: EnvironmentId; id: ProjectId }) {
  return `${project.environmentId}:${project.id}`;
}

function ProjectBoard({
  environmentId,
  projectId,
  capture,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly capture: boolean;
}) {
  const gt = useGT();
  const query = useAtomValue(serverEnvironment.boardLive({ environmentId, input: { projectId } }));
  const canEdit = useAtomValue(serverEnvironment.createBoardCard.permissionAtom(environmentId));
  const create = useAtomCommand(serverEnvironment.createBoardCard, { label: "board card create" });
  const update = useAtomCommand(serverEnvironment.updateBoardCard, { label: "board card update" });
  const remove = useAtomCommand(serverEnvironment.deleteBoardCard, { label: "board card delete" });
  const syncIssues = useAtomCommand(serverEnvironment.syncBoardIssues, {
    label: "board issue sync",
  });
  const issuesSupported = useIssuesSupported();
  const newThread = useNewThreadHandler();
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState<string | null>(null);
  const [view, setView] = useState<"columns" | "graph">("columns");

  const runSync = async () => {
    if (!canEdit || !issuesSupported) return;
    setSyncing(true);
    const result = await syncIssues({ environmentId, input: { projectId } });
    setSyncing(false);
    if (result._tag !== "Success") return;
    const { added, moved, unavailable } = result.value;
    setSyncNote(
      unavailable ??
        (added + moved === 0
          ? gt`Issues are up to date.`
          : gt`${{ added }} added, ${{ moved }} moved from issues.`),
    );
  };

  const autopilotNote = (card: BoardCard) => {
    if (card.autopilot == null) return null;
    const { attempts, note } = card.autopilot;
    if (attempts >= BOARD_AUTOPILOT_MAX_ATTEMPTS) {
      return gt`Autopilot gave up after ${{ attempts }} failed tries; edit the card to retry. ${{ reason: note ?? "" }}`;
    }
    return note === null ? null : gt`Autopilot: ${{ reason: note }}`;
  };

  const data = AsyncResult.getOrElse(query, () => null);
  if (data === null) {
    return (
      <p className="p-6 text-muted-foreground text-sm">
        {query._tag === "Failure" ? gt`Could not load the board.` : gt`Loading board…`}
      </p>
    );
  }
  const byId = new Map(data.cards.map((card) => [card.id as string, card]));
  const items: BoardItem[] = data.cards.map((card) => ({
    id: card.id,
    column: card.column,
    title: card.title,
    body: card.body,
    issue: card.issue,
    byAgent: card.createdBy === "agent",
    linked: card.threadId !== null,
    claimed: false,
    claimedByMe: false,
    role: card.role,
    dependsOn: card.dependsOn,
    waitingOn: waitingOn(card, byId).map((dependency) => dependency.title),
    autopilotNote: autopilotNote(card),
  }));

  const sendToChat = async (card: BoardCard) => {
    const started = await newThread(scopeProjectRef(environmentId, projectId), {
      prompt: boardPromptForCard({ ...card, localCardId: card.id }),
    });
    if (started === null) return;
    await update({
      environmentId,
      input: { id: card.id, column: "in_progress", threadId: started.threadId },
    });
  };

  const id = (value: string) => value as BoardCardId;
  const actions: BoardItemActions = {
    canEdit,
    move: (cardId, column, beforeId) =>
      void update({
        environmentId,
        input: { id: id(cardId), column, beforeId: beforeId === null ? null : id(beforeId) },
      }),
    sendToChat: (item) => {
      const card = byId.get(item.id);
      if (card) void sendToChat(card);
    },
    edit: (cardId, { title, body, role, dependsOn }) =>
      void update({
        environmentId,
        input: {
          id: id(cardId),
          title,
          body,
          ...(role === undefined ? {} : { role }),
          ...(dependsOn === undefined ? {} : { dependsOn: dependsOn.map(id) }),
        },
      }),
    dependencyOptions: (cardId) =>
      data.cards
        .filter(
          (card) =>
            card.id !== cardId &&
            card.column !== "ideas" &&
            (card.column !== "done" || byId.get(cardId)?.dependsOn.includes(card.id)),
        )
        .map((card) => ({ id: card.id, title: card.title })),
    unlink: (cardId) => void update({ environmentId, input: { id: id(cardId), threadId: null } }),
    remove: (cardId) => void remove({ environmentId, input: { id: id(cardId) } }),
    claim: null,
    release: null,
    renderStatus: (item) => {
      const threadId = byId.get(item.id)?.threadId;
      return threadId ? (
        <ThreadStatusLink environmentId={environmentId} threadId={threadId} />
      ) : null;
    },
  };

  return (
    <>
      <div className="flex shrink-0 items-center gap-2 px-4 pt-3 text-muted-foreground text-xs">
        <ToggleGroup
          aria-label={gt`Board view`}
          value={[view]}
          onValueChange={(next) => {
            const value = next[0];
            if (value === "columns" || value === "graph") setView(value);
          }}
        >
          <Toggle value="columns">
            <KanbanIcon />
            <T>Columns</T>
          </Toggle>
          <Toggle value="graph">
            <NetworkIcon />
            <T>Graph</T>
          </Toggle>
        </ToggleGroup>
        <div className="flex-1" />
        <BoardAutopilotControl
          environmentId={environmentId}
          projectId={projectId}
          settings={data.autopilot ?? { enabled: false, maxRunning: 1 }}
          canEdit={canEdit}
        />
        {issuesSupported && canEdit ? (
          <>
            {syncNote === null ? null : <span>{syncNote}</span>}
            <Button
              size="compact"
              variant="outline"
              disabled={syncing}
              onClick={() => void runSync()}
            >
              <RefreshIcon refreshing={syncing} />
              <T>Sync issues</T>
            </Button>
          </>
        ) : null}
      </div>
      {view === "graph" ? (
        <BoardGraph items={items} renderStatus={actions.renderStatus} />
      ) : (
        <BoardColumns
          items={items}
          actions={actions}
          onCapture={(title) => void create({ environmentId, input: { projectId, title } })}
          autoFocusCapture={capture}
        />
      )}
    </>
  );
}
