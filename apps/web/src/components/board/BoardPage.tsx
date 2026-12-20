import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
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
import { KanbanIcon, NetworkIcon, UserIcon, UsersIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { AppRouteModal, AppRouteModalClose } from "~/components/AppRouteModal";
import { Button } from "~/components/ui/button";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useIssuesSupported } from "~/state/environments";
import { useProjects } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { useTeamSession, useTeams } from "~/team/teamState";

import { waitingOn } from "./board.logic";
import { BoardAutopilotControl } from "./BoardAutopilotControl";
import { BoardCardPanel } from "./BoardCardPanel";
import { BoardColumns, type BoardItem, type BoardItemActions } from "./BoardColumns";
import { BoardGraph } from "./BoardGraph";
import { TeamBoard } from "./TeamBoard";
import { ThreadStatusLink } from "./ThreadStatusLink";

const LOCAL_SOURCE = "local";

export type BoardView = "columns" | "graph";

/** Draws the board's header with the board's own controls at its end. */
export type BoardHeader = (trailing: ReactNode) => ReactNode;

export function BoardPage() {
  const gt = useGT();
  const search = useSearch({ from: "/_chat/board" });
  const navigate = useNavigate({ from: "/board" });
  const session = useTeamSession();
  const teams = useTeams(session);
  const [view, setView] = useState<BoardView>("columns");
  const projects = useProjects().filter((project) => !project.archivedAt && !project.isScratch);
  const project =
    projects.find(
      (candidate) =>
        candidate.environmentId === search.environmentId && candidate.id === search.projectId,
    ) ?? projects[0];
  const myTeams = session
    ? teams.teams.filter((team) =>
        teams.members.some(
          (member) => member.team_id === team.id && member.user_id === session.userId,
        ),
      )
    : [];
  const team = myTeams.find((candidate) => candidate.id === search.team) ?? null;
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

  const header: BoardHeader = (trailing) => (
    <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b py-2 ps-5 pe-2">
      <KanbanIcon className="size-4 text-muted-foreground" aria-hidden />
      <h1 className="me-1 font-medium text-sm">
        <T>Board</T>
      </h1>
      {project ? (
        <Select value={projectKey(project)} onValueChange={selectProject}>
          <SelectTrigger aria-label={gt`Board project`} className="w-44" size="xs">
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
          <SelectTrigger aria-label={gt`Whose board`} className="w-40" size="xs">
            <SelectValue>
              <span className="flex min-w-0 items-center gap-1.5">
                {team ? (
                  <UsersIcon className="size-3.5 shrink-0" aria-hidden />
                ) : (
                  <UserIcon className="size-3.5 shrink-0" aria-hidden />
                )}
                <span className="truncate">{team ? team.name : gt`Just me`}</span>
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value={LOCAL_SOURCE} label={gt`Just me`}>
              <T>Just me</T>
            </SelectItem>
            {myTeams.length > 0 ? <SelectSeparator /> : null}
            {myTeams.map((candidate) => (
              <SelectItem key={candidate.id} value={candidate.id} label={candidate.name}>
                {candidate.name}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : null}
      {team ? null : (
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
            <T>Board</T>
          </Toggle>
          <Toggle value="graph">
            <NetworkIcon />
            <T>Graph</T>
          </Toggle>
        </ToggleGroup>
      )}
      <div className="flex-1" />
      {trailing}
      {team ? null : (
        <Button size="compact" variant="ghost-muted" onClick={() => void navigate({ to: "/team" })}>
          <UsersIcon />
          <T>Teams</T>
        </Button>
      )}
      <AppRouteModalClose />
    </header>
  );

  return (
    <AppRouteModal label={gt`Board`}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {!project ? (
          <>
            {header(null)}
            <p className="p-6 text-muted-foreground text-sm">
              <T>Add a project to start a board.</T>
            </p>
          </>
        ) : team && session ? (
          repoKey ? (
            <TeamBoard
              key={`${team.id}:${projectKey(project)}`}
              header={header}
              session={session}
              team={team}
              members={teams.members.filter((member) => member.team_id === team.id)}
              repoKey={repoKey}
              environmentId={project.environmentId}
              projectId={project.id}
              capture={search.capture === true}
            />
          ) : (
            <>
              {header(null)}
              <p className="p-6 text-muted-foreground text-sm">
                <T>
                  This project has no Git remote, so it cannot share a board. Push it to GitHub or
                  another host first.
                </T>
              </p>
            </>
          )
        ) : (
          <ProjectBoard
            key={projectKey(project)}
            header={header}
            view={view}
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
  header,
  view,
  environmentId,
  projectId,
  capture,
}: {
  readonly header: BoardHeader;
  readonly view: BoardView;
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
  const [openId, setOpenId] = useState<string | null>(null);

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

  const data = AsyncResult.getOrElse(query, () => null);
  if (data === null) {
    return (
      <>
        {header(null)}
        <p className="p-6 text-muted-foreground text-sm">
          {query._tag === "Failure" ? gt`Could not load the board.` : gt`Loading board…`}
        </p>
      </>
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
    autopilotFailures: card.autopilot?.attempts ?? 0,
    autopilotNote: card.autopilot?.note ?? null,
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
    create: (column, title) => void create({ environmentId, input: { projectId, title, column } }),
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
        .map((card) => ({ id: card.id, title: card.title, column: card.column })),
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
      {header(
        <>
          {syncNote === null ? null : (
            <span className="max-w-60 truncate text-muted-foreground text-xs">{syncNote}</span>
          )}
          <BoardAutopilotControl
            environmentId={environmentId}
            projectId={projectId}
            settings={data.autopilot ?? { enabled: false, maxRunning: 1 }}
            running={
              data.cards.filter((card) => card.column === "in_progress" && card.threadId !== null)
                .length
            }
            canEdit={canEdit}
          />
          {issuesSupported && canEdit ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="outline"
                    aria-label={gt`Sync issues`}
                    disabled={syncing}
                    onClick={() => void runSync()}
                  />
                }
              >
                <RefreshIcon refreshing={syncing} />
              </TooltipTrigger>
              <TooltipPopup>
                <T>Sync issues</T>
              </TooltipPopup>
            </Tooltip>
          ) : null}
        </>,
      )}
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {view === "graph" ? (
            <BoardGraph
              items={items}
              actions={actions}
              onOpen={setOpenId}
              renderStatus={actions.renderStatus}
            />
          ) : (
            <BoardColumns
              items={items}
              actions={actions}
              onOpen={setOpenId}
              autoFocusCapture={capture}
            />
          )}
        </div>
        <BoardCardPanel
          item={items.find((item) => item.id === openId) ?? null}
          actions={actions}
          onClose={() => setOpenId(null)}
        />
      </div>
    </>
  );
}
