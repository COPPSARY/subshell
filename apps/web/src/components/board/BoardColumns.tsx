import { BOARD_COLUMNS, BOARD_ROLES, type BoardColumn, type BoardRole } from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  BotIcon,
  CircleCheckIcon,
  EllipsisIcon,
  HourglassIcon,
  MessageSquarePlusIcon,
} from "lucide-react";
import { useRef, useState, type DragEvent, type FormEvent, type ReactNode } from "react";

import { IssueGlyph } from "~/components/issue/issuePresentation";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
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
import { cn } from "~/lib/utils";

import { insertBeforeId } from "./board.logic";

export const COLUMN_LABELS: Record<BoardColumn, string> = {
  ideas: msg("Ideas"),
  todo: msg("To do"),
  in_progress: msg("In progress"),
  review: msg("Review"),
  done: msg("Done"),
};

export const ROLE_LABELS: Record<BoardRole, string> = {
  planner: msg("Planner"),
  builder: msg("Builder"),
  reviewer: msg("Reviewer"),
  tester: msg("Tester"),
};

const NO_ROLE = "none";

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
  /** What autopilot last reported for the card, if anything. */
  readonly autopilotNote: string | null;
}

/** A card the edit form can offer as a dependency. */
export interface BoardDependencyOption {
  readonly id: string;
  readonly title: string;
}

export interface BoardItemActions {
  readonly canEdit: boolean;
  readonly move: (id: string, column: BoardColumn, beforeId: string | null) => void;
  readonly sendToChat: (item: BoardItem) => void;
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

export function BoardColumns({
  items,
  actions,
  onCapture,
  autoFocusCapture,
}: {
  readonly items: ReadonlyArray<BoardItem>;
  readonly actions: BoardItemActions;
  readonly onCapture: ((title: string) => void) | null;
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
            onCapture={column === "ideas" && actions.canEdit ? onCapture : null}
            autoFocusCapture={autoFocusCapture}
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
  onCapture,
  autoFocusCapture,
}: {
  readonly column: BoardColumn;
  readonly items: ReadonlyArray<BoardItem>;
  readonly dragging: string | null;
  readonly setDragging: (id: string | null) => void;
  readonly actions: BoardItemActions;
  readonly onCapture: ((title: string) => void) | null;
  readonly autoFocusCapture: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const [dropBefore, setDropBefore] = useState<string | null | undefined>(undefined);
  const listRef = useRef<HTMLDivElement>(null);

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
        <span className="tabular-nums">{items.length}</span>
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
        {items.map((item) => (
          <div key={item.id}>
            {dropBefore === item.id ? <DropMarker /> : null}
            <BoardCardView
              item={item}
              actions={actions}
              onDragStart={() => setDragging(item.id)}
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
  item,
  actions,
  onDragStart,
  onDragEnd,
}: {
  readonly item: BoardItem;
  readonly actions: BoardItemActions;
  readonly onDragStart: () => void;
  readonly onDragEnd: () => void;
}) {
  const gt = useGT();
  const [editing, setEditing] = useState(false);

  if (editing) {
    return <CardEditForm item={item} actions={actions} onDone={() => setEditing(false)} />;
  }

  // Someone else's card stays theirs to send; a free card is anyone's to pick up.
  const canSend = actions.canEdit && item.column !== "done" && (!item.claimed || item.claimedByMe);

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
      className="flex flex-col gap-1.5 rounded-lg border bg-background p-2.5 shadow-xs/5"
    >
      <div className="flex items-start gap-1.5">
        <p className="min-w-0 flex-1 break-words text-sm">{item.title}</p>
        {actions.canEdit ? (
          <CardMenu
            item={item}
            actions={actions}
            canSend={canSend}
            onEdit={() => setEditing(true)}
          />
        ) : null}
      </div>
      {item.body ? (
        <p className="line-clamp-3 whitespace-pre-wrap break-words text-muted-foreground text-xs">
          {item.body}
        </p>
      ) : null}
      {item.waitingOn.length > 0 && item.column !== "done" ? (
        <p className="inline-flex items-start gap-1 text-muted-foreground text-xs">
          <HourglassIcon className="mt-0.5 size-3 shrink-0" aria-hidden />
          <span className="line-clamp-2">
            {gt`Waiting on ${{ cards: item.waitingOn.join(", ") }}`}
          </span>
        </p>
      ) : null}
      {item.autopilotNote === null ? null : (
        <p className="inline-flex items-start gap-1 text-warning-foreground text-xs">
          <BotIcon className="mt-0.5 size-3 shrink-0" aria-hidden />
          <span className="line-clamp-3 break-words">{item.autopilotNote}</span>
        </p>
      )}
      <CardFooter item={item} actions={actions} canSend={canSend} />
    </article>
  );
}

function CardEditForm({
  item,
  actions,
  onDone,
}: {
  readonly item: BoardItem;
  readonly actions: BoardItemActions;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [role, setRole] = useState<BoardRole | null>(item.role);
  const [dependsOn, setDependsOn] = useState<ReadonlyArray<string>>(item.dependsOn);
  const options = actions.dependencyOptions?.(item.id) ?? null;
  return (
    <form
      data-card-id={item.id}
      className="flex flex-col gap-2 rounded-lg border bg-background p-2"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget.elements;
        const title = (form.namedItem("title") as HTMLInputElement).value.trim();
        const body = (form.namedItem("body") as HTMLTextAreaElement).value;
        if (title !== "") {
          actions.edit(item.id, {
            title: title.slice(0, 200),
            body,
            ...(options === null ? {} : { role, dependsOn }),
          });
        }
        onDone();
      }}
    >
      <Input name="title" size="sm" defaultValue={item.title} maxLength={200} autoFocus />
      <Textarea name="body" defaultValue={item.body} placeholder={gt`Details for the agent`} />
      {options === null ? null : (
        <>
          <Select
            value={role ?? NO_ROLE}
            onValueChange={(value) =>
              setRole(value === null || value === NO_ROLE ? null : (value as BoardRole))
            }
          >
            <SelectTrigger aria-label={gt`Role`} size="sm">
              <SelectValue>{role === null ? gt`Any role` : m(ROLE_LABELS[role])}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value={NO_ROLE} label={gt`Any role`}>
                <T>Any role</T>
              </SelectItem>
              {BOARD_ROLES.map((candidate) => (
                <SelectItem key={candidate} value={candidate} label={m(ROLE_LABELS[candidate])}>
                  {m(ROLE_LABELS[candidate])}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          {options.length > 0 ? (
            <fieldset className="flex flex-col gap-1">
              <legend className="pb-1 text-muted-foreground text-xs">
                <T>Waits on</T>
              </legend>
              <div className="flex max-h-32 flex-col gap-1 overflow-y-auto">
                {options.map((option) => (
                  <label key={option.id} className="flex items-center gap-2 text-xs">
                    <Checkbox
                      checked={dependsOn.includes(option.id)}
                      onCheckedChange={(checked) =>
                        setDependsOn(
                          checked
                            ? [...dependsOn, option.id]
                            : dependsOn.filter((id) => id !== option.id),
                        )
                      }
                    />
                    <span className="truncate">{option.title}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
        </>
      )}
      <div className="flex justify-end gap-1">
        <Button type="button" size="compact" variant="ghost" onClick={onDone}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" size="compact">
          <T>Save</T>
        </Button>
      </div>
    </form>
  );
}

function CardMenu({
  item,
  actions,
  canSend,
  onEdit,
}: {
  readonly item: BoardItem;
  readonly actions: BoardItemActions;
  readonly canSend: boolean;
  readonly onEdit: () => void;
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
        {canSend ? (
          <MenuItem onClick={() => actions.sendToChat(item)}>
            <T>Send to chat</T>
          </MenuItem>
        ) : null}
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
        <MenuItem onClick={onEdit}>
          <T>Edit</T>
        </MenuItem>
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

function CardFooter({
  item,
  actions,
  canSend,
}: {
  readonly item: BoardItem;
  readonly actions: BoardItemActions;
  readonly canSend: boolean;
}) {
  const m = useMessages();
  return (
    <div className="flex items-center gap-2 text-muted-foreground text-xs">
      {item.issue ? (
        <a
          href={item.issue.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 tabular-nums hover:text-foreground hover:underline"
        >
          {item.issue.state === "closed" ? (
            <CircleCheckIcon className="size-3" aria-hidden />
          ) : (
            <IssueGlyph.issue className="size-3" aria-hidden />
          )}
          {item.issue.displayKey}
        </a>
      ) : null}
      {item.role ? (
        <Badge variant="outline" size="sm">
          {m(ROLE_LABELS[item.role])}
        </Badge>
      ) : null}
      {item.byAgent ? (
        <span className="inline-flex items-center gap-1">
          <BotIcon className="size-3" aria-hidden />
          <T>Agent</T>
        </span>
      ) : null}
      <div className="flex-1" />
      {item.linked || item.claimed ? (
        actions.renderStatus(item)
      ) : canSend ? (
        <Button size="compact" variant="ghost-muted" onClick={() => actions.sendToChat(item)}>
          <MessageSquarePlusIcon />
          <T>Send to chat</T>
        </Button>
      ) : null}
    </div>
  );
}
