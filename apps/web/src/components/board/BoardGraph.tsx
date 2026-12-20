import { T, useGT, useMessages } from "gt-react";
import { CheckIcon, CircleAlertIcon, HourglassIcon, PlayIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { ScrollArea } from "~/components/ui/scroll-area";
import { cn } from "~/lib/utils";

import { dependencyChain, GRAPH_NODE, layoutBoardGraph } from "./board.logic";
import { type BoardItem, type BoardItemActions, canStartCard, isReadyCard } from "./BoardColumns";
import { Chip, COLUMN_LABELS, ColumnDot, RoleChip } from "./boardPresentation";

const LAYER_LABEL_HEIGHT = 28;

/** The board's agreed work as a dependency graph: what waits on what, and who is on each card. */
export function BoardGraph({
  items,
  actions,
  onOpen,
  renderStatus,
}: {
  readonly items: ReadonlyArray<BoardItem>;
  readonly actions: BoardItemActions;
  readonly onOpen: (id: string) => void;
  readonly renderStatus: (item: BoardItem) => ReactNode;
}) {
  const gt = useGT();
  const markerId = useId();
  const [selected, setSelected] = useState<string | null>(null);
  const [hideDone, setHideDone] = useState(false);
  const shown = hideDone ? items.filter((item) => item.column !== "done") : items;
  const layout = layoutBoardGraph(shown);
  const byId = new Map(shown.map((item) => [item.id, item]));
  const focus = selected !== null && byId.has(selected) ? selected : null;
  const chain = focus === null ? null : dependencyChain(shown, focus);

  if (layout.nodes.length === 0) {
    return (
      <p className="p-6 text-muted-foreground text-sm">
        <T>
          Cards in To do and later show here, laid out by what they wait on. Ask an agent to plan
          work, or give cards dependencies when you open them.
        </T>
      </p>
    );
  }

  const layerLabel = (level: number) =>
    level === 0
      ? gt`Start here`
      : level === layout.layers - 1
        ? gt({ context: "graph column heading, the final step" })`Last`
        : gt({ context: "graph column heading, a following step" })`Then`;
  const focusItem = focus === null ? null : byId.get(focus);
  const focusNode = focus === null ? null : layout.nodes.find((node) => node.id === focus);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-4 px-4 pt-3 text-muted-foreground text-xs">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm border border-success" aria-hidden />
          <T>Ready to start</T>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-warning" aria-hidden />
          <T>Agent working</T>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="size-2.5 rounded-sm border border-destructive bg-destructive/10"
            aria-hidden
          />
          <T>Needs attention</T>
        </span>
        <span>
          <T>Arrows point to the card that waits.</T>
        </span>
        <div className="flex-1" />
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-foreground">
          <Checkbox checked={hideDone} onCheckedChange={(checked) => setHideDone(checked)} />
          <T>Hide done</T>
        </label>
      </div>
      <ScrollArea className="min-h-0 flex-1" scrollbarGutter>
        <div
          className="p-4"
          onKeyDown={(event) => {
            if (event.key === "Escape") setSelected(null);
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) setSelected(null);
          }}
        >
          <div
            className="relative"
            style={{
              width: layout.width,
              height: layout.height + LAYER_LABEL_HEIGHT + (focusNode ? 140 : 0),
            }}
          >
            {Array.from({ length: layout.layers }, (_, level) => (
              <span
                key={level}
                className="absolute top-0 font-medium text-2xs text-muted-foreground uppercase tracking-wide"
                style={{ left: level * (GRAPH_NODE.width + GRAPH_NODE.gapX) }}
              >
                {layerLabel(level)}
              </span>
            ))}
            <svg
              className="pointer-events-none absolute inset-x-0 overflow-visible text-muted-foreground/50"
              style={{ top: LAYER_LABEL_HEIGHT }}
              width={layout.width}
              height={layout.height}
              aria-hidden
            >
              <defs>
                <marker
                  id={`${markerId}-arrow`}
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path d="M0 0 10 5 0 10z" fill="currentColor" />
                </marker>
                <marker
                  id={`${markerId}-focus`}
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                  className="text-primary"
                >
                  <path d="M0 0 10 5 0 10z" fill="currentColor" />
                </marker>
              </defs>
              {layout.edges.map((edge) => {
                const inChain = chain !== null && chain.has(edge.from) && chain.has(edge.to);
                return (
                  <path
                    key={`${edge.from}->${edge.to}`}
                    d={edge.path}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={inChain ? 2 : 1.5}
                    markerEnd={`url(#${markerId}-${inChain ? "focus" : "arrow"})`}
                    className={cn(
                      inChain && "text-primary",
                      chain !== null && !inChain && "opacity-30",
                    )}
                  />
                );
              })}
            </svg>
            {layout.nodes.map((node) => {
              const item = byId.get(node.id);
              if (item === undefined) return null;
              return (
                <GraphNode
                  key={node.id}
                  item={item}
                  x={node.x}
                  y={node.y + LAYER_LABEL_HEIGHT}
                  selected={focus === node.id}
                  dimmed={chain !== null && !chain.has(node.id)}
                  renderStatus={renderStatus}
                  onSelect={() => setSelected(focus === node.id ? null : node.id)}
                  onOpen={() => onOpen(node.id)}
                />
              );
            })}
            {focusItem && focusNode ? (
              <FocusDetails
                item={focusItem}
                items={shown}
                actions={actions}
                x={focusNode.x}
                y={focusNode.y + LAYER_LABEL_HEIGHT + GRAPH_NODE.height + 8}
                onOpen={() => onOpen(focusItem.id)}
              />
            ) : null}
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}

function GraphNode({
  item,
  x,
  y,
  selected,
  dimmed,
  renderStatus,
  onSelect,
  onOpen,
}: {
  readonly item: BoardItem;
  readonly x: number;
  readonly y: number;
  readonly selected: boolean;
  readonly dimmed: boolean;
  readonly renderStatus: (item: BoardItem) => ReactNode;
  readonly onSelect: () => void;
  readonly onOpen: () => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const ready = isReadyCard(item);
  const waiting = item.column === "done" ? [] : item.waitingOn;
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      onDoubleClick={onOpen}
      className={cn(
        "absolute flex flex-col gap-1 overflow-hidden rounded-lg border bg-background p-2.5 text-start shadow-xs/5 outline-none transition-opacity hover:border-ring/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        ready && "border-success/60",
        item.column === "in_progress" && "border-warning/60",
        item.autopilotFailures > 0 && "border-s-2 border-s-destructive",
        item.column === "done" && "opacity-60",
        selected && "border-primary ring-2 ring-primary/20",
        dimmed && "opacity-35",
      )}
      style={{ left: x, top: y, width: GRAPH_NODE.width, height: GRAPH_NODE.height }}
    >
      <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
        <ColumnDot column={item.column} />
        {m(COLUMN_LABELS[item.column])}
      </span>
      <span className="truncate font-medium text-sm">{item.title}</span>
      <span className="flex min-w-0 items-center gap-1 text-muted-foreground text-xs">
        {item.linked || item.claimed ? (
          renderStatus(item)
        ) : (
          <>
            {item.role ? <RoleChip role={item.role} /> : null}
            {ready ? (
              <Chip tone="success">
                <CheckIcon aria-hidden />
                <T>Ready</T>
              </Chip>
            ) : null}
            {waiting.length > 0 ? (
              <Chip>
                <HourglassIcon aria-hidden />
                {gt`Waits on ${{ count: waiting.length }}`}
              </Chip>
            ) : null}
            {item.autopilotFailures > 0 ? (
              <Chip tone="danger">
                <CircleAlertIcon aria-hidden />
                <T>Failed</T>
              </Chip>
            ) : null}
          </>
        )}
      </span>
    </button>
  );
}

function FocusDetails({
  item,
  items,
  actions,
  x,
  y,
  onOpen,
}: {
  readonly item: BoardItem;
  readonly items: ReadonlyArray<BoardItem>;
  readonly actions: BoardItemActions;
  readonly x: number;
  readonly y: number;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const titles = new Map(items.map((candidate) => [candidate.id, candidate.title]));
  const waitsOn = item.dependsOn.flatMap((id) => titles.get(id) ?? []);
  const unblocks = items
    .filter((candidate) => candidate.dependsOn.includes(item.id))
    .map((candidate) => candidate.title);
  const ready = isReadyCard(item);
  const startable = canStartCard(item, actions) && !item.linked && !item.claimed;
  return (
    <div
      className="absolute z-10 flex w-80 flex-col gap-2 rounded-xl border bg-popover p-3 text-xs shadow-lg/5"
      style={{ left: x, top: y }}
    >
      <p className="font-medium text-sm">{item.title}</p>
      <dl className="flex flex-col gap-2">
        <DetailRow label={<T>Waits on</T>} values={waitsOn} />
        <DetailRow label={<T>Unblocks</T>} values={unblocks} />
        {item.column === "todo" ? (
          <DetailRow
            label={<T>Starts</T>}
            values={[
              ready
                ? gt`Now, with autopilot on`
                : item.role === null
                  ? gt`When you give it a role`
                  : gt`When the cards it waits on are done`,
            ]}
          />
        ) : null}
      </dl>
      <div className="flex justify-end gap-1">
        <Button size="xs" variant="outline" onClick={onOpen}>
          <T>Open card</T>
        </Button>
        {startable ? (
          <Button size="xs" onClick={() => actions.sendToChat(item)}>
            <PlayIcon />
            {gt({ context: "button, starts an agent thread for a board card" })`Start`}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function DetailRow({
  label,
  values,
}: {
  readonly label: ReactNode;
  readonly values: ReadonlyArray<string>;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      {values.length === 0 ? (
        <dd>{gt`None`}</dd>
      ) : (
        values.map((value, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- two cards may share a title.
          <dd key={index} className="truncate">
            {value}
          </dd>
        ))
      )}
    </div>
  );
}
