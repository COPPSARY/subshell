import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  BOARD_COLUMNS,
  type BoardCard,
  type BoardCardId,
  type BoardColumn,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  BotIcon,
  CircleCheckIcon,
  EllipsisIcon,
  KanbanIcon,
  MessageSquarePlusIcon,
} from "lucide-react";

import { IssueGlyph } from "~/components/issue/issuePresentation";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { useIssuesSupported } from "~/state/environments";
import { useRef, useState, type DragEvent, type FormEvent } from "react";

import { AppRouteModal, AppRouteModalClose } from "~/components/AppRouteModal";
import { resolveThreadStatusPill } from "~/components/Sidebar.logic";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import { ScrollArea } from "~/components/ui/scroll-area";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Textarea } from "~/components/ui/textarea";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { cn } from "~/lib/utils";
import { serverEnvironment } from "~/state/server";
import { useProjects, useQuietThreadShell } from "~/state/entities";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";

import { boardPromptForCard, insertBeforeId } from "./board.logic";

const COLUMN_LABELS: Record<BoardColumn, string> = {
  ideas: msg("Ideas"),
  todo: msg("To do"),
  in_progress: msg("In progress"),
  review: msg("Review"),
  done: msg("Done"),
};

const CARD_DRAG_TYPE = "application/x-subshell-board-card";

export function BoardPage() {
  const gt = useGT();
  const search = useSearch({ from: "/_chat/board" });
  const navigate = useNavigate({ from: "/board" });
  const projects = useProjects().filter((project) => !project.archivedAt && !project.isScratch);
  const project =
    projects.find(
      (candidate) =>
        candidate.environmentId === search.environmentId && candidate.id === search.projectId,
    ) ?? projects[0];

  const selectProject = (key: string | null) => {
    const next = projects.find((candidate) => projectKey(candidate) === key);
    if (next === undefined) return;
    void navigate({
      search: { environmentId: next.environmentId, projectId: next.id },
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
          <div className="flex-1" />
          <AppRouteModalClose />
        </header>
        {project ? (
          <ProjectBoard
            key={projectKey(project)}
            environmentId={project.environmentId}
            projectId={project.id}
            capture={search.capture === true}
          />
        ) : (
          <p className="p-6 text-muted-foreground text-sm">
            <T>Add a project to start a board.</T>
          </p>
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
  const [dragging, setDragging] = useState<BoardCardId | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState<string | null>(null);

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
      <p className="p-6 text-muted-foreground text-sm">
        {query._tag === "Failure" ? gt`Could not load the board.` : gt`Loading board…`}
      </p>
    );
  }
  const columns = new Map<BoardColumn, BoardCard[]>(BOARD_COLUMNS.map((column) => [column, []]));
  for (const card of data.cards) columns.get(card.column)?.push(card);

  const move = (id: BoardCardId, column: BoardColumn, beforeId: BoardCardId | null) =>
    void update({ environmentId, input: { id, column, beforeId } });

  const sendToChat = async (card: BoardCard) => {
    const started = await newThread(scopeProjectRef(environmentId, projectId), {
      prompt: boardPromptForCard(card),
    });
    if (started === null) return;
    await update({
      environmentId,
      input: { id: card.id, column: "in_progress", threadId: started.threadId },
    });
  };

  const actions: CardActions = {
    canEdit,
    move,
    sendToChat: (card) => void sendToChat(card),
    edit: (id, title, body) => void update({ environmentId, input: { id, title, body } }),
    unlink: (id) => void update({ environmentId, input: { id, threadId: null } }),
    remove: (id) => void remove({ environmentId, input: { id } }),
  };

  return (
    <>
      {issuesSupported && canEdit ? (
        <div className="flex shrink-0 items-center justify-end gap-2 px-4 pt-3 text-muted-foreground text-xs">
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
        </div>
      ) : null}
      <ScrollArea className="min-h-0 flex-1" scrollbarGutter>
        <div className="flex min-h-full gap-3 p-4">
          {BOARD_COLUMNS.map((column) => (
            <BoardColumnView
              key={column}
              column={column}
              cards={columns.get(column) ?? []}
              environmentId={environmentId}
              dragging={dragging}
              setDragging={setDragging}
              actions={actions}
              onCapture={
                column === "ideas" && canEdit
                  ? (title) => void create({ environmentId, input: { projectId, title } })
                  : null
              }
              autoFocusCapture={capture}
            />
          ))}
        </div>
      </ScrollArea>
    </>
  );
}

interface CardActions {
  readonly canEdit: boolean;
  readonly move: (id: BoardCardId, column: BoardColumn, beforeId: BoardCardId | null) => void;
  readonly sendToChat: (card: BoardCard) => void;
  readonly edit: (id: BoardCardId, title: string, body: string) => void;
  readonly unlink: (id: BoardCardId) => void;
  readonly remove: (id: BoardCardId) => void;
}

function BoardColumnView({
  column,
  cards,
  environmentId,
  dragging,
  setDragging,
  actions,
  onCapture,
  autoFocusCapture,
}: {
  readonly column: BoardColumn;
  readonly cards: ReadonlyArray<BoardCard>;
  readonly environmentId: EnvironmentId;
  readonly dragging: BoardCardId | null;
  readonly setDragging: (id: BoardCardId | null) => void;
  readonly actions: CardActions;
  readonly onCapture: ((title: string) => void) | null;
  readonly autoFocusCapture: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const [dropBefore, setDropBefore] = useState<BoardCardId | null | undefined>(undefined);
  const listRef = useRef<HTMLDivElement>(null);

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (dragging === null || !actions.canEdit) return;
    event.preventDefault();
    const elements = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-card-id]") ?? [])];
    setDropBefore(
      insertBeforeId(
        elements.map((element) => {
          const rect = element.getBoundingClientRect();
          return { id: element.dataset.cardId as BoardCardId, midY: rect.top + rect.height / 2 };
        }),
        event.clientY,
      ),
    );
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const id = event.dataTransfer.getData(CARD_DRAG_TYPE) as BoardCardId;
    const before = dropBefore ?? null;
    setDropBefore(undefined);
    setDragging(null);
    if (id && before !== id) actions.move(id, column, before);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem("title") as HTMLInputElement;
    const title = input.value.trim();
    if (title === "" || onCapture === null) return;
    onCapture(title.slice(0, 200));
    input.value = "";
  };

  return (
    <section
      aria-label={m(COLUMN_LABELS[column])}
      className={cn(
        "flex min-w-52 flex-1 basis-0 flex-col rounded-xl bg-muted/40 p-2",
        dropBefore !== undefined && "ring-1 ring-ring/40",
      )}
      onDragOver={onDragOver}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDropBefore(undefined);
        }
      }}
      onDrop={onDrop}
    >
      <h2 className="flex items-center justify-between px-1.5 pb-2 font-medium text-muted-foreground text-xs">
        <span>{m(COLUMN_LABELS[column])}</span>
        <span className="tabular-nums">{cards.length}</span>
      </h2>
      {onCapture ? (
        <form onSubmit={submit} className="pb-2">
          <Input
            name="title"
            size="sm"
            maxLength={200}
            autoFocus={autoFocusCapture}
            placeholder={gt`Capture an idea…`}
            aria-label={gt`New idea`}
          />
        </form>
      ) : null}
      <div ref={listRef} className="flex flex-col gap-2">
        {cards.map((card) => (
          <div key={card.id}>
            {dropBefore === card.id ? <DropMarker /> : null}
            <BoardCardView
              card={card}
              environmentId={environmentId}
              actions={actions}
              onDragStart={() => setDragging(card.id)}
              onDragEnd={() => {
                setDragging(null);
                setDropBefore(undefined);
              }}
            />
          </div>
        ))}
        {dropBefore === null ? <DropMarker /> : null}
      </div>
    </section>
  );
}

function DropMarker() {
  return <div className="mb-2 h-0.5 rounded-full bg-primary" aria-hidden />;
}

function BoardCardView({
  card,
  environmentId,
  actions,
  onDragStart,
  onDragEnd,
}: {
  readonly card: BoardCard;
  readonly environmentId: EnvironmentId;
  readonly actions: CardActions;
  readonly onDragStart: () => void;
  readonly onDragEnd: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [editing, setEditing] = useState(false);

  if (editing) {
    return (
      <form
        data-card-id={card.id}
        className="flex flex-col gap-2 rounded-lg border bg-background p-2"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget.elements;
          const title = (form.namedItem("title") as HTMLInputElement).value.trim();
          const body = (form.namedItem("body") as HTMLTextAreaElement).value;
          if (title !== "") actions.edit(card.id, title.slice(0, 200), body);
          setEditing(false);
        }}
      >
        <Input name="title" size="sm" defaultValue={card.title} maxLength={200} autoFocus />
        <Textarea name="body" defaultValue={card.body} placeholder={gt`Details for the agent`} />
        <div className="flex justify-end gap-1">
          <Button type="button" size="compact" variant="ghost" onClick={() => setEditing(false)}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" size="compact">
            <T>Save</T>
          </Button>
        </div>
      </form>
    );
  }

  return (
    <article
      data-card-id={card.id}
      draggable={actions.canEdit}
      onDragStart={(event) => {
        event.dataTransfer.setData(CARD_DRAG_TYPE, card.id);
        event.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      className="flex flex-col gap-1.5 rounded-lg border bg-background p-2.5 shadow-xs/5"
    >
      <div className="flex items-start gap-1.5">
        <p className="min-w-0 flex-1 break-words text-sm">{card.title}</p>
        {actions.canEdit ? (
          <Menu>
            <MenuTrigger
              render={<Button size="icon-xs" variant="ghost-muted" />}
              aria-label={gt`Card actions`}
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={() => actions.sendToChat(card)}>
                <T>Send to chat</T>
              </MenuItem>
              <MenuItem onClick={() => setEditing(true)}>
                <T>Edit</T>
              </MenuItem>
              <MenuSeparator />
              {BOARD_COLUMNS.filter((column) => column !== card.column).map((column) => (
                <MenuItem key={column} onClick={() => actions.move(card.id, column, null)}>
                  {gt`Move to ${{ column: m(COLUMN_LABELS[column]) }}`}
                </MenuItem>
              ))}
              <MenuSeparator />
              {card.threadId !== null ? (
                <MenuItem onClick={() => actions.unlink(card.id)}>
                  <T>Unlink thread</T>
                </MenuItem>
              ) : null}
              <MenuItem variant="destructive" onClick={() => actions.remove(card.id)}>
                <T>Delete</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        ) : null}
      </div>
      {card.body ? (
        <p className="line-clamp-3 whitespace-pre-wrap break-words text-muted-foreground text-xs">
          {card.body}
        </p>
      ) : null}
      <div className="flex items-center gap-2 text-muted-foreground text-xs">
        {card.issue ? (
          <a
            href={card.issue.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 tabular-nums hover:text-foreground hover:underline"
          >
            {card.issue.state === "closed" ? (
              <CircleCheckIcon className="size-3" aria-hidden />
            ) : (
              <IssueGlyph.issue className="size-3" aria-hidden />
            )}
            {card.issue.displayKey}
          </a>
        ) : null}
        {card.createdBy === "agent" ? (
          <span className="inline-flex items-center gap-1">
            <BotIcon className="size-3" aria-hidden />
            <T>Agent</T>
          </span>
        ) : null}
        <div className="flex-1" />
        {card.threadId !== null ? (
          <CardThreadStatus environmentId={environmentId} card={card} />
        ) : actions.canEdit && card.column !== "done" ? (
          <Button size="compact" variant="ghost-muted" onClick={() => actions.sendToChat(card)}>
            <MessageSquarePlusIcon />
            <T>Send to chat</T>
          </Button>
        ) : null}
      </div>
    </article>
  );
}

function CardThreadStatus({
  environmentId,
  card,
}: {
  readonly environmentId: EnvironmentId;
  readonly card: BoardCard;
}) {
  const m = useMessages();
  const gt = useGT();
  const navigate = useNavigate();
  const ref = card.threadId === null ? null : scopeThreadRef(environmentId, card.threadId);
  const thread = useQuietThreadShell(ref);
  if (ref === null) return null;
  if (thread === null) {
    return <span>{gt`Not started`}</span>;
  }
  const pill = resolveThreadStatusPill({ thread });
  const label = pill ? m(pill.label) : gt`Idle`;
  return (
    <button
      type="button"
      className={cn(
        "inline-flex max-w-36 items-center gap-1.5 truncate rounded-sm hover:underline",
        pill?.colorClass,
      )}
      aria-label={`${label}: ${thread.title}`}
      onClick={() =>
        void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) })
      }
    >
      <span
        className={cn("size-1.5 shrink-0 rounded-full", pill?.dotClass ?? "bg-muted-foreground")}
      />
      <span className="truncate">{label}</span>
    </button>
  );
}
