import type { BoardColumn, EnvironmentId, ProjectId } from "@t3tools/contracts";

export interface BoardSearch {
  readonly environmentId?: EnvironmentId;
  readonly projectId?: ProjectId;
  /** Focus the idea field on open, for quick capture from the command palette. */
  readonly capture?: boolean;
  /** A team's shared board instead of this machine's. */
  readonly team?: string;
}

export function boardSearchFromUrl(search: Record<string, unknown>): BoardSearch {
  return {
    ...(typeof search.environmentId === "string"
      ? { environmentId: search.environmentId as EnvironmentId }
      : {}),
    ...(typeof search.projectId === "string" ? { projectId: search.projectId as ProjectId } : {}),
    ...(search.capture === true || search.capture === "true" ? { capture: true } : {}),
    ...(typeof search.team === "string" ? { team: search.team } : {}),
  };
}

/** The card a drop at `pointerY` lands before, or `null` for the end of the column. */
export function insertBeforeId<Id extends string>(
  cards: ReadonlyArray<{ readonly id: Id; readonly midY: number }>,
  pointerY: number,
): Id | null {
  return cards.find((card) => pointerY < card.midY)?.id ?? null;
}

/** A position that sorts before `beforeId` in a column, or after its last card. */
export function positionBefore(
  others: ReadonlyArray<{ readonly id: string; readonly position: number }>,
  beforeId: string | null,
): number {
  const sorted = others.toSorted((a, b) => a.position - b.position);
  const index = beforeId === null ? -1 : sorted.findIndex((card) => card.id === beforeId);
  if (index === -1) return (sorted.at(-1)?.position ?? 0) + 1;
  const after = sorted[index]!.position;
  const before = index === 0 ? after - 1 : sorted[index - 1]!.position;
  return (before + after) / 2;
}

export interface GraphCard {
  readonly id: string;
  readonly column: BoardColumn;
  readonly dependsOn: ReadonlyArray<string>;
}

/** The unfinished cards `card` still waits on. */
export function waitingOn<C extends GraphCard>(card: C, byId: ReadonlyMap<string, C>): C[] {
  return card.dependsOn.flatMap((id) => {
    const dependency = byId.get(id);
    return dependency === undefined || dependency.column === "done" ? [] : [dependency];
  });
}

/** `id` with every card it waits on and every card that waits on it, however far removed. */
export function dependencyChain(cards: ReadonlyArray<GraphCard>, id: string): ReadonlySet<string> {
  const dependents = new Map<string, string[]>();
  for (const card of cards) {
    for (const dependency of card.dependsOn) {
      (dependents.get(dependency) ?? dependents.set(dependency, []).get(dependency)!).push(card.id);
    }
  }
  const byId = new Map(cards.map((card) => [card.id, card]));
  const chain = new Set<string>([id]);
  const walk = (start: string, next: (current: string) => ReadonlyArray<string>) => {
    const queue = [start];
    for (let current = queue.pop(); current !== undefined; current = queue.pop()) {
      for (const neighbour of next(current)) {
        if (chain.has(neighbour) || !byId.has(neighbour)) continue;
        chain.add(neighbour);
        queue.push(neighbour);
      }
    }
  };
  walk(id, (current) => byId.get(current)?.dependsOn ?? []);
  walk(id, (current) => dependents.get(current) ?? []);
  return chain;
}

export const GRAPH_NODE = { width: 248, height: 92, gapX: 72, gapY: 16 } as const;

export interface GraphLayout {
  readonly nodes: ReadonlyArray<{ readonly id: string; readonly x: number; readonly y: number }>;
  readonly edges: ReadonlyArray<{
    readonly from: string;
    readonly to: string;
    readonly path: string;
  }>;
  readonly width: number;
  readonly height: number;
  /** How many dependency steps wide the graph is. */
  readonly layers: number;
}

const COLUMN_ORDER: Record<BoardColumn, number> = {
  in_progress: 0,
  review: 1,
  todo: 2,
  done: 3,
  ideas: 4,
};

/**
 * Lays cards out left to right by dependency depth: a card sits one step right of the deepest
 * card it waits on. Ideas stay off the graph; they are not agreed work yet.
 */
export function layoutBoardGraph(cards: ReadonlyArray<GraphCard>): GraphLayout {
  const shown = cards.filter((card) => card.column !== "ideas");
  const byId = new Map(shown.map((card) => [card.id, card]));
  const depth = new Map<string, number>();
  const depthOf = (card: GraphCard, path: Set<string>): number => {
    const known = depth.get(card.id);
    if (known !== undefined) return known;
    // The server refuses loops; this guard only keeps a corrupt row from hanging the page.
    if (path.has(card.id)) return 0;
    path.add(card.id);
    let level = 0;
    for (const id of card.dependsOn) {
      const dependency = byId.get(id);
      if (dependency) level = Math.max(level, depthOf(dependency, path) + 1);
    }
    path.delete(card.id);
    depth.set(card.id, level);
    return level;
  };
  const layers: GraphCard[][] = [];
  for (const card of shown) {
    const level = depthOf(card, new Set());
    (layers[level] ??= []).push(card);
  }
  const { width, height, gapX, gapY } = GRAPH_NODE;
  const linked = new Set<string>();
  for (const card of shown) {
    for (const id of card.dependsOn) {
      if (!byId.has(id)) continue;
      linked.add(id);
      linked.add(card.id);
    }
  }
  // Linked cards lead their layer so plans sit together at the top, each card level with the
  // cards it waits on; unlinked cards follow in board order.
  const row = new Map<string, number>();
  const anchor = (card: GraphCard) => {
    const rows = card.dependsOn.flatMap((id) => row.get(id) ?? []);
    return rows.length === 0 ? 0 : rows.reduce((sum, value) => sum + value, 0) / rows.length;
  };
  const position = new Map<string, { x: number; y: number }>();
  layers.forEach((layer, level) => {
    layer
      .toSorted(
        (a, b) =>
          Number(linked.has(b.id)) - Number(linked.has(a.id)) ||
          anchor(a) - anchor(b) ||
          COLUMN_ORDER[a.column] - COLUMN_ORDER[b.column],
      )
      .forEach((card, index) => {
        row.set(card.id, index);
        position.set(card.id, { x: level * (width + gapX), y: index * (height + gapY) });
      });
  });
  const edges = shown.flatMap((card) =>
    card.dependsOn.flatMap((from) => {
      const start = position.get(from);
      const end = position.get(card.id);
      if (!start || !end) return [];
      const x1 = start.x + width;
      const y1 = start.y + height / 2;
      const x2 = end.x;
      const y2 = end.y + height / 2;
      const bend = (x2 - x1) / 2;
      return [
        {
          from,
          to: card.id,
          path: `M ${x1} ${y1} C ${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`,
        },
      ];
    }),
  );
  const tallest = Math.max(0, ...layers.map((layer) => layer?.length ?? 0));
  return {
    nodes: shown.map((card) => ({ id: card.id, ...position.get(card.id)! })),
    edges,
    width: Math.max(0, layers.length * (width + gapX) - gapX),
    height: Math.max(0, tallest * (height + gapY) - gapY),
    layers: layers.length,
  };
}
