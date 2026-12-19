import { T, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { ScrollArea } from "~/components/ui/scroll-area";
import { cn } from "~/lib/utils";

import { GRAPH_NODE, layoutBoardGraph } from "./board.logic";
import { type BoardItem, COLUMN_LABELS, ROLE_LABELS } from "./BoardColumns";

/** The board's agreed work as a dependency graph: what waits on what, and who is on each card. */
export function BoardGraph({
  items,
  renderStatus,
}: {
  readonly items: ReadonlyArray<BoardItem>;
  readonly renderStatus: (item: BoardItem) => ReactNode;
}) {
  const m = useMessages();
  const layout = layoutBoardGraph(items);
  const byId = new Map(items.map((item) => [item.id, item]));

  if (layout.nodes.length === 0) {
    return (
      <p className="p-6 text-muted-foreground text-sm">
        <T>
          Cards in To do and later show here, laid out by what they wait on. Ask an agent to plan
          work, or give cards dependencies when you edit them.
        </T>
      </p>
    );
  }

  return (
    <ScrollArea className="min-h-0 flex-1" scrollbarGutter>
      <div className="p-4">
        <div className="relative" style={{ width: layout.width, height: layout.height }}>
          <svg
            className="pointer-events-none absolute inset-0 overflow-visible text-border"
            width={layout.width}
            height={layout.height}
            aria-hidden
          >
            {layout.edges.map((edge) => (
              <path
                key={`${edge.from}->${edge.to}`}
                d={edge.path}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.5}
                className={cn(byId.get(edge.from)?.column === "done" && "opacity-50")}
              />
            ))}
          </svg>
          {layout.nodes.map((node) => {
            const item = byId.get(node.id);
            if (item === undefined) return null;
            const ready = item.column === "todo" && item.waitingOn.length === 0;
            return (
              <article
                key={node.id}
                className={cn(
                  "absolute flex flex-col justify-between gap-1 rounded-lg border bg-background p-2 text-xs shadow-xs/5",
                  item.column === "in_progress" && "border-primary/50",
                  item.column === "done" && "opacity-60",
                )}
                style={{
                  left: node.x,
                  top: node.y,
                  width: GRAPH_NODE.width,
                  height: GRAPH_NODE.height,
                }}
              >
                <p className="line-clamp-2 break-words text-sm leading-snug">{item.title}</p>
                <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                  <span className="shrink-0">{m(COLUMN_LABELS[item.column])}</span>
                  {item.role ? (
                    <span className="shrink-0">· {m(ROLE_LABELS[item.role])}</span>
                  ) : null}
                  <div className="flex-1" />
                  {item.linked || item.claimed ? (
                    renderStatus(item)
                  ) : ready ? (
                    <span className="text-success-foreground">
                      <T>Ready</T>
                    </span>
                  ) : item.column === "todo" ? (
                    <span>
                      <T>Waiting</T>
                    </span>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </ScrollArea>
  );
}
