import type { EnvironmentId, MemoryEntry, MemoryKind, ProjectId } from "@t3tools/contracts";

export interface MemorySearch {
  readonly environmentId?: EnvironmentId;
  readonly projectId?: ProjectId;
  /** Open the new-entry form on arrival, for capture from the command palette. */
  readonly add?: boolean;
}

export function memorySearchFromUrl(search: Record<string, unknown>): MemorySearch {
  return {
    ...(typeof search.environmentId === "string"
      ? { environmentId: search.environmentId as EnvironmentId }
      : {}),
    ...(typeof search.projectId === "string" ? { projectId: search.projectId as ProjectId } : {}),
    ...(search.add === true || search.add === "true" ? { add: true } : {}),
  };
}

/** Entries whose kind matches and whose text holds every word of `filter`, newest first. */
export function filterMemoryEntries(
  entries: ReadonlyArray<MemoryEntry>,
  filter: string,
  kind: MemoryKind | null,
): ReadonlyArray<MemoryEntry> {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((entry) => {
    if (kind !== null && entry.kind !== kind) return false;
    const text = `${entry.title}\n${entry.body}\n${entry.tags.join(" ")}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** Tags typed as a comma- or space-separated list. */
export function parseTags(text: string): ReadonlyArray<string> {
  return [
    ...new Set(
      text
        .split(/[,\s]+/)
        .map((tag) => tag.trim().toLowerCase())
        .filter(Boolean),
    ),
  ].slice(0, 8);
}
