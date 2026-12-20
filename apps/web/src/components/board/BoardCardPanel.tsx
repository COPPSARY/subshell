import {
  BOARD_AUTOPILOT_MAX_ATTEMPTS,
  BOARD_COLUMNS,
  BOARD_ROLES,
  type BoardColumn,
  type BoardRole,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { CircleAlertIcon, PlayIcon, SearchIcon, Trash2Icon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Textarea } from "~/components/ui/textarea";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";

import { canStartCard, type BoardItem, type BoardItemActions } from "./BoardColumns";
import { COLUMN_LABELS, ColumnDot, ROLE_LABELS } from "./boardPresentation";

const ANY_ROLE = "any";

/** A card opened from the board or the graph: everything about it, editable in one place. */
export function BoardCardPanel({
  item,
  actions,
  onClose,
}: {
  readonly item: BoardItem | null;
  readonly actions: BoardItemActions;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  if (item === null) return null;
  return (
    <aside
      aria-label={gt`Card details`}
      className="flex w-md max-w-1/2 shrink-0 flex-col border-s bg-background"
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <CardForm key={item.id} item={item} actions={actions} onClose={onClose} />
    </aside>
  );
}

function CardForm({
  item,
  actions,
  onClose,
}: {
  readonly item: BoardItem;
  readonly actions: BoardItemActions;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [title, setTitle] = useState(item.title);
  const [body, setBody] = useState(item.body);
  const [role, setRole] = useState<BoardRole | null>(item.role);
  const [dependsOn, setDependsOn] = useState<ReadonlyArray<string>>(item.dependsOn);
  const [find, setFind] = useState("");
  const options = actions.dependencyOptions?.(item.id) ?? null;
  const canEdit = actions.canEdit;
  const shownOptions =
    options === null
      ? []
      : options.filter((option) => option.title.toLowerCase().includes(find.trim().toLowerCase()));
  const changed =
    title.trim() !== item.title ||
    body !== item.body ||
    role !== item.role ||
    dependsOn.join(",") !== item.dependsOn.join(",");

  const save = () => {
    const trimmed = title.trim();
    if (trimmed === "") return;
    actions.edit(item.id, {
      title: trimmed.slice(0, 200),
      body,
      ...(options === null ? {} : { role, dependsOn }),
    });
    onClose();
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="flex shrink-0 items-center gap-2 border-b py-2 ps-4 pe-2">
        <h2 className="sr-only">{item.title}</h2>
        <Select
          value={item.column}
          disabled={!canEdit}
          onValueChange={(value) => {
            if (value !== null && value !== item.column) {
              actions.move(item.id, value as BoardColumn, null);
            }
          }}
        >
          <SelectTrigger size="xs" className="w-36" aria-label={gt`Column`}>
            <SelectValue>
              <span className="flex items-center gap-2">
                <ColumnDot column={item.column} />
                {m(COLUMN_LABELS[item.column])}
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {BOARD_COLUMNS.map((column) => (
              <SelectItem key={column} value={column} label={m(COLUMN_LABELS[column])}>
                <span className="flex items-center gap-2">
                  <ColumnDot column={column} />
                  {m(COLUMN_LABELS[column])}
                </span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <div className="flex-1" />
        {canStartCard(item, actions) && !item.linked && !item.claimed ? (
          <Button
            type="button"
            size="xs"
            onClick={() => {
              actions.sendToChat(item);
              onClose();
            }}
          >
            <PlayIcon />
            {gt({ context: "button, starts an agent thread for a board card" })`Start`}
          </Button>
        ) : null}
        <Button
          type="button"
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt({ context: "button, closes the panel" })`Close`}
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        <Input
          aria-label={gt`Title`}
          value={title}
          maxLength={200}
          disabled={!canEdit}
          onChange={(event) => setTitle(event.target.value)}
        />
        {item.autopilotFailures > 0 ? (
          <div className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/6 p-3 text-xs">
            <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />
            <div className="flex flex-col gap-1">
              <p className="font-medium">
                {item.autopilotFailures >= BOARD_AUTOPILOT_MAX_ATTEMPTS
                  ? gt`Autopilot stopped after ${{ attempts: item.autopilotFailures }} failed tries and asked a planner to rework this card.`
                  : gt`Autopilot failed ${{ attempts: item.autopilotFailures }} of ${{ max: BOARD_AUTOPILOT_MAX_ATTEMPTS }} tries and will try again.`}
              </p>
              {item.autopilotNote ? (
                <p className="break-words text-muted-foreground">{item.autopilotNote}</p>
              ) : null}
              <p className="text-muted-foreground">
                <T>Change the card to let autopilot start it fresh.</T>
              </p>
            </div>
          </div>
        ) : null}
        <label className="flex flex-col gap-1.5 text-muted-foreground text-xs">
          <T>Details for the agent</T>
          <Textarea
            value={body}
            disabled={!canEdit}
            className="min-h-28"
            placeholder={gt`What to build, where, and how to check it`}
            onChange={(event) => setBody(event.target.value)}
          />
        </label>
        {options === null ? null : (
          <>
            <div className="flex flex-col gap-1.5 text-muted-foreground text-xs">
              <T>Role</T>
              <ToggleGroup
                aria-label={gt`Role`}
                value={[role ?? ANY_ROLE]}
                disabled={!canEdit}
                onValueChange={(next) => {
                  const value = next[0];
                  if (value === undefined) return;
                  setRole(value === ANY_ROLE ? null : (value as BoardRole));
                }}
              >
                <Toggle value={ANY_ROLE}>
                  <T>Any</T>
                </Toggle>
                {BOARD_ROLES.map((candidate) => (
                  <Toggle key={candidate} value={candidate}>
                    {m(ROLE_LABELS[candidate])}
                  </Toggle>
                ))}
              </ToggleGroup>
            </div>
            <div className="flex flex-col gap-1.5 text-muted-foreground text-xs">
              <span>
                <T>Waits on</T>
              </span>
              {options.length === 0 ? (
                <p>
                  <T>Cards in To do and later can be picked here.</T>
                </p>
              ) : (
                <div className="overflow-hidden rounded-lg border">
                  {options.length > 6 ? (
                    <div className="flex items-center gap-2 border-b px-2.5">
                      <SearchIcon className="size-3.5 shrink-0" aria-hidden />
                      <input
                        className="h-8 min-w-0 flex-1 bg-transparent text-foreground text-sm outline-none"
                        value={find}
                        placeholder={gt`Find a card…`}
                        aria-label={gt`Find a card`}
                        onChange={(event) => setFind(event.target.value)}
                      />
                    </div>
                  ) : null}
                  <div className="max-h-56 overflow-y-auto">
                    {shownOptions.map((option) => (
                      <label
                        key={option.id}
                        className="flex items-center gap-2.5 border-b px-2.5 py-2 text-foreground text-sm last:border-b-0"
                      >
                        <Checkbox
                          checked={dependsOn.includes(option.id)}
                          disabled={!canEdit}
                          onCheckedChange={(checked) =>
                            setDependsOn(
                              checked
                                ? [...dependsOn, option.id]
                                : dependsOn.filter((id) => id !== option.id),
                            )
                          }
                        />
                        <span className="min-w-0 flex-1 truncate">{option.title}</span>
                        <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground text-xs">
                          <ColumnDot column={option.column} />
                          {m(COLUMN_LABELS[option.column])}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
        {item.linked || item.claimed ? (
          <div className="flex flex-col gap-1.5 text-muted-foreground text-xs">
            <T>Working on it</T>
            <div className="flex items-center gap-2 rounded-lg border px-2.5 py-2">
              {actions.renderStatus(item)}
            </div>
          </div>
        ) : null}
      </div>
      {canEdit ? (
        <div className="flex shrink-0 items-center gap-1 border-t p-3">
          <Button
            type="button"
            size="sm"
            variant="ghost-destructive"
            onClick={() => {
              actions.remove(item.id);
              onClose();
            }}
          >
            <Trash2Icon />
            <T>Delete</T>
          </Button>
          {actions.unlink && item.linked ? (
            <Button
              type="button"
              size="sm"
              variant="ghost-muted"
              onClick={() => actions.unlink?.(item.id)}
            >
              <T>Unlink thread</T>
            </Button>
          ) : null}
          {actions.release && item.claimed ? (
            <Button
              type="button"
              size="sm"
              variant="ghost-muted"
              onClick={() => actions.release?.(item.id)}
            >
              {item.claimedByMe ? <T>Release</T> : <T>Free this card</T>}
            </Button>
          ) : null}
          <div className="flex-1" />
          <Button type="button" size="sm" variant="ghost" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" size="sm" disabled={!changed || title.trim() === ""}>
            <T>Save</T>
          </Button>
        </div>
      ) : null}
    </form>
  );
}
