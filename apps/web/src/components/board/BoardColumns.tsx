import {
  BOARD_AUTOPILOT_MAX_ATTEMPTS,
  BOARD_COLUMNS,
  type BoardColumn,
  type BoardRole,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import {
  BotIcon,
  CheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  EllipsisIcon,
  HourglassIcon,
  PlayIcon,
  PlusIcon,
} from "lucide-react";
import {
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
} from "react";

import { IssueGlyph } from "~/components/issue/issuePresentation";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import { ScrollArea } from "~/components/ui/scroll-area";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

import { insertBeforeId } from "./board.logic";
import { Chip, COLUMN_LABELS, ColumnDot, RoleChip } from "./boardPresentation";

const CARD_DRAG_TYPE = "application/x-subshell-board-card";

/** One card as both boards draw it: this machine's board and a team's shared board. */
export interface BoardItem {
  readonly id: string;
  readonly column: BoardColumn;
  readonly title: string;
  readonly body: string;
  readonly issue: {
    readonly displayKey: string;
    readonly url: string;
    readonly state: "open" | "closed";
  } | null;
  readonly byAgent: boolean;
  /** A thread on this machine works on the card. */
  readonly linked: boolean;
  /** Someone on the team took the card. */
  readonly claimed: boolean;
  readonly claimedByMe: boolean;
  /** Only this machine's board has roles and dependencies; a team board leaves them empty. */
  readonly role: BoardRole | null;
  readonly dependsOn: ReadonlyArray<string>;
  /** Titles of the unfinished cards this one waits on. */
  readonly waitingOn: ReadonlyArray<string>;
  /** Threads autopilot started for the card that failed. */
  readonly autopilotFailures: number;
  /** What autopilot last reported for the card, if anything. */
  readonly autopilotNote: string | null;
}

/** A card the edit form can offer as a dependency. */
export interface BoardDependencyOption {
  readonly id: string;
  readonly title: string;
  readonly column: BoardColumn;
}

export interface BoardItemActions {
  readonly canEdit: boolean;
  readonly move: (id: string, column: BoardColumn, beforeId: string | null) => void;
  readonly sendToChat: (item: BoardItem) => void;
  readonly create: ((column: BoardColumn, title: string) => void) | null;
  readonly edit: (
    id: string,
    change: {
      readonly title: string;
      readonly body: string;
      readonly role?: BoardRole | null;
      readonly dependsOn?: ReadonlyArray<string>;
    },
  ) => void;
  /** Cards a card may wait on, or `null` where the board has no dependencies. */
  readonly dependencyOptions: ((id: string) => ReadonlyArray<BoardDependencyOption>) | null;
  readonly unlink: ((id: string) => void) | null;
  readonly remove: (id: string) => void;
  readonly claim: ((id: string) => void) | null;
  readonly release: ((id: string) => void) | null;
  /** Who works on a claimed or linked card, and how their agent is doing. */
  readonly renderStatus: (item: BoardItem) => ReactNode;
}

/** Whether a card can be handed to an agent from this machine now. */
export function canStartCard(item: BoardItem, actions: BoardItemActions) {
  // Someone else's card stays theirs to send; a free card is anyone's to pick up.
  return actions.canEdit && item.column !== "done" && (!item.claimed || item.claimedByMe);
}

/** A To do card with a role and nothing left to wait on: autopilot may start it. */
export function isReadyCard(item: BoardItem) {
  return item.column === "todo" && item.role !== null && item.waitingOn.length === 0;
}

export function BoardColumns({
  items,
  actions,
  onOpen,
  autoFocusCapture,
}: {
  readonly items: ReadonlyArray<BoardItem>;
  readonly actions: BoardItemActions;
  readonly onOpen: (id: string) => void;
  readonly autoFocusCapture: boolean;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const columns = new Map<BoardColumn, BoardItem[]>(BOARD_COLUMNS.map((column) => [column, []]));
  for (const item of items) columns.get(item.column)?.push(item);

  return (
    <ScrollArea className="min-h-0 flex-1" scrollbarGutter>
      <div className="flex min-h-full gap-3 p-4">
        {BOARD_COLUMNS.map((column) => (
          <BoardColumnView
            key={column}
            column={column}
            items={columns.get(column) ?? []}
            dragging={dragging}
            setDragging={setDragging}
            actions={actions}
            onOpen={onOpen}
            autoFocusCapture={column === "ideas" && autoFocusCapture}
          />
        ))}
      </div>
    </ScrollArea>
  );
}

function BoardColumnView({
  column,
  items,
  dragging,
  setDragging,
  actions,
  onOpen,
  autoFocusCapture,
}: {
  readonly column: BoardColumn;
  readonly items: ReadonlyArray<BoardItem>;
  readonly dragging: string | null;
  readonly setDragging: (id: string | null) => void;
  readonly actions: BoardItemActions;
  readonly onOpen: (id: string) => void;
  readonly autoFocusCapture: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const [dropBefore, setDropBefore] = useState<string | null | undefined>(undefined);
  // Ideas always offers a quick capture; the other columns open one from their + button.
  const [adding, setAdding] = useState(column === "ideas");
  const listRef = useRef<HTMLDivElement>(null);
  const create = actions.canEdit ? actions.create : null;

  const onDragOver = (event: DragEvent<HTMLElement>) => {
    if (dragging === null || !actions.canEdit) return;
    event.preventDefault();
    const elements = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-card-id]") ?? [])];
    setDropBefore(
      insertBeforeId(
        elements.map((element) => {
          const rect = element.getBoundingClientRect();
          return { id: element.dataset.cardId ?? "", midY: rect.top + rect.height / 2 };
        }),
        event.clientY,
      ),
    );
  };

  const onDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    const id = event.dataTransfer.getData(CARD_DRAG_TYPE);
    const before = dropBefore ?? null;
    setDropBefore(undefined);
    setDragging(null);
    if (id && before !== id) actions.move(id, column, before);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem("title") as HTMLInputElement;
    const title = input.value.trim();
    if (title === "" || create === null) return;
    create(column, title.slice(0, 200));
    input.value = "";
  };

  return (
    <section
      aria-label={m(COLUMN_LABELS[column])}
      className={cn(
        "flex min-w-56 flex-1 basis-0 flex-col rounded-xl border bg-muted/50 dark:bg-muted/30",
        dropBefore !== undefined && "border-primary/50",
      )}
      onDragOver={onDragOver}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDropBefore(undefined);
        }
      }}
      onDrop={onDrop}
    >
      <h2 className="flex h-10 shrink-0 items-center gap-2 ps-3 pe-1.5 font-medium text-sm">
        <ColumnDot column={column} />
        <span className="truncate">{m(COLUMN_LABELS[column])}</span>
        <span className="rounded-full border bg-background px-1.5 text-2xs text-muted-foreground tabular-nums leading-4">
          {items.length}
        </span>
        <div className="flex-1" />
        {create && column !== "ideas" ? (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Add a card to ${{ column: m(COLUMN_LABELS[column]) }}`}
            onClick={() => setAdding(!adding)}
          >
            <PlusIcon />
          </Button>
        ) : null}
      </h2>
      {create && adding ? (
        <form onSubmit={submit} className="px-2 pb-2">
          <Input
            name="title"
            size="sm"
            maxLength={200}
            autoFocus={autoFocusCapture || column !== "ideas"}
            placeholder={column === "ideas" ? gt`Capture an idea…` : gt`Add a card…`}
            aria-label={column === "ideas" ? gt`New idea` : gt`New card`}
            onKeyDown={(event) => {
              if (event.key === "Escape" && column !== "ideas") setAdding(false);
            }}
          />
        </form>
      ) : null}
      <div ref={listRef} className="flex flex-col gap-2 px-2 pb-2">
        {items.map((item) => (
          <div key={item.id}>
            {dropBefore === item.id ? <DropMarker /> : null}
            <BoardCardView
              item={item}
              actions={actions}
              onOpen={() => onOpen(item.id)}
              onDragStart={() => setDragging(item.id)}
              onDragEnd={() => {
                setDragging(null);
                setDropBefore(undefined);
              }}
            />
          </div>
        ))}
        {dropBefore === null ? <DropMarker /> : null}
        {items.length === 0 && !adding ? (
          <p className="flex h-24 items-center justify-center rounded-lg border border-dashed text-muted-foreground text-xs">
            <T>No cards</T>
          </p>
        ) : null}
      </div>
    </section>
  );
}

function DropMarker() {
  return <div className="mb-2 h-0.5 rounded-full bg-primary" aria-hidden />;
}

/** Clicks on the card's own controls act on them, not open the card. */
function fromControl(event: MouseEvent<HTMLElement>) {
  return (event.target as HTMLElement).closest("button, a, input, [role=menuitem]") !== null;
}

function BoardCardView({
  item,
  actions,
  onOpen,
  onDragStart,
  onDragEnd,
}: {
  readonly item: BoardItem;
  readonly actions: BoardItemActions;
  readonly onOpen: () => void;
  readonly onDragStart: () => void;
  readonly onDragEnd: () => void;
}) {
  const gt = useGT();
  const canStart = canStartCard(item, actions);
  const busy = item.linked || item.claimed;
  const failed = item.autopilotFailures > 0;

  return (
    <article
      data-card-id={item.id}
      draggable={actions.canEdit}
      onDragStart={(event) => {
        event.dataTransfer.setData(CARD_DRAG_TYPE, item.id);
        event.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onClick={(event) => {
        if (!fromControl(event)) onOpen();
      }}
      className={cn(
        "group relative flex cursor-pointer flex-col gap-1.5 rounded-lg border bg-background p-2.5 shadow-xs/5 hover:border-ring/40",
        failed && "border-s-2 border-s-destructive",
        item.column === "done" && "opacity-70",
      )}
    >
      <button
        type="button"
        className={cn(
          "min-w-0 break-words text-start font-medium text-sm leading-snug outline-none focus-visible:underline",
          item.column === "done" && "text-muted-foreground line-through",
        )}
        onClick={onOpen}
      >
        {item.title}
      </button>
      {item.body ? (
        <p className="line-clamp-2 whitespace-pre-wrap break-words text-muted-foreground text-xs">
          {item.body}
        </p>
      ) : null}
      <CardChips item={item} />
      {item.autopilotNote !== null && failed ? (
        <p className="line-clamp-2 break-words text-destructive-foreground text-xs">
          {item.autopilotNote}
        </p>
      ) : null}
      {busy ? (
        <div className="flex min-w-0 items-center gap-2 border-t pt-2 text-muted-foreground text-xs">
          {actions.renderStatus(item)}
        </div>
      ) : null}
      {actions.canEdit ? (
        <div className="absolute end-1.5 top-1.5 flex items-center gap-1 rounded-md bg-background opacity-0 shadow-xs/5 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 has-[[data-popup-open]]:opacity-100">
          {actions.claim && !item.claimed && item.column !== "done" ? (
            <Button size="xs" variant="outline" onClick={() => actions.claim?.(item.id)}>
              <T>Claim</T>
            </Button>
          ) : null}
          {canStart && !busy ? (
            <Button size="xs" onClick={() => actions.sendToChat(item)}>
              <PlayIcon />
              {gt({ context: "button, starts an agent thread for a board card" })`Start`}
            </Button>
          ) : null}
          <CardMenu item={item} actions={actions} onOpen={onOpen} />
        </div>
      ) : null}
    </article>
  );
}

function CardChips({ item }: { readonly item: BoardItem }) {
  const gt = useGT();
  const waiting = item.column !== "done" ? item.waitingOn : [];
  const gaveUp = item.autopilotFailures >= BOARD_AUTOPILOT_MAX_ATTEMPTS;
  const chips: ReactNode[] = [];
  if (item.issue) {
    chips.push(
      <a
        key="issue"
        href={item.issue.url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex h-5 items-center gap-1 rounded-md border bg-muted/60 px-1.5 text-2xs text-muted-foreground tabular-nums hover:text-foreground"
      >
        {item.issue.state === "closed" ? (
          <CircleCheckIcon className="size-3" aria-hidden />
        ) : (
          <IssueGlyph.issue className="size-3" aria-hidden />
        )}
        {item.issue.displayKey}
      </a>,
    );
  }
  if (item.role) chips.push(<RoleChip key="role" role={item.role} />);
  if (isReadyCard(item)) {
    chips.push(
      <Chip key="ready" tone="success">
        <CheckIcon aria-hidden />
        <T>Ready</T>
      </Chip>,
    );
  }
  if (waiting.length > 0) {
    chips.push(
      <Tooltip key="waiting">
        <TooltipTrigger
          render={
            <span className="inline-flex">
              <Chip>
                <HourglassIcon aria-hidden />
                {gt`Waits on ${{ count: waiting.length }}`}
              </Chip>
            </span>
          }
        />
        <TooltipPopup className="max-w-72">{waiting.join(", ")}</TooltipPopup>
      </Tooltip>,
    );
  }
  if (item.autopilotFailures > 0) {
    chips.push(
      <Chip key="failed" tone="danger">
        <CircleAlertIcon aria-hidden />
        {gaveUp
          ? gt`Autopilot gave up`
          : gt`Failed ${{ attempts: item.autopilotFailures }} of ${{ max: BOARD_AUTOPILOT_MAX_ATTEMPTS }}`}
      </Chip>,
    );
  }
  if (item.byAgent) {
    chips.push(
      <Chip key="agent">
        <BotIcon aria-hidden />
        <T>Saved by agent</T>
      </Chip>,
    );
  }
  return chips.length > 0 ? <div className="flex flex-wrap items-center gap-1">{chips}</div> : null;
}

function CardMenu({
  item,
  actions,
  onOpen,
}: {
  readonly item: BoardItem;
  readonly actions: BoardItemActions;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <Menu>
      <MenuTrigger
        render={<Button size="icon-xs" variant="ghost-muted" />}
        aria-label={gt`Card actions`}
      >
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={onOpen}>
          <T>Open card</T>
        </MenuItem>
        {actions.claim && !item.claimed ? (
          <MenuItem onClick={() => actions.claim?.(item.id)}>
            <T>Claim</T>
          </MenuItem>
        ) : null}
        {actions.release && item.claimed ? (
          <MenuItem onClick={() => actions.release?.(item.id)}>
            {item.claimedByMe ? <T>Release</T> : <T>Free this card</T>}
          </MenuItem>
        ) : null}
        <MenuSeparator />
        {BOARD_COLUMNS.filter((column) => column !== item.column).map((column) => (
          <MenuItem key={column} onClick={() => actions.move(item.id, column, null)}>
            {gt`Move to ${{ column: m(COLUMN_LABELS[column]) }}`}
          </MenuItem>
        ))}
        <MenuSeparator />
        {actions.unlink && item.linked ? (
          <MenuItem onClick={() => actions.unlink?.(item.id)}>
            <T>Unlink thread</T>
          </MenuItem>
        ) : null}
        <MenuItem variant="destructive" onClick={() => actions.remove(item.id)}>
          <T>Delete</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
