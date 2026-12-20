import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  MEMORY_BODY_MAX,
  MEMORY_KINDS,
  MEMORY_TITLE_MAX,
  type MemoryEntry,
  type MemoryKind,
  type ProjectId,
} from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT, useMessages } from "gt-react";
import { BotIcon, BrainIcon, EllipsisIcon, PencilIcon, PlusIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";

import { AppRouteModal, AppRouteModalClose } from "~/components/AppRouteModal";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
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
import { useProjects } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

import { filterMemoryEntries, parseTags } from "./memory.logic";

const KIND_LABELS: Record<MemoryKind, string> = {
  architecture: msg("Architecture"),
  schema: msg("Schema"),
  api: msg("API"),
  convention: msg("Convention"),
  decision: msg("Decision"),
  bug: msg("Known bug"),
};

export function MemoryPage() {
  const gt = useGT();
  const search = useSearch({ from: "/_chat/memory" });
  const navigate = useNavigate({ from: "/memory" });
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
      search: (previous) => ({
        ...previous,
        environmentId: next.environmentId,
        projectId: next.id,
      }),
      replace: true,
    });
  };

  return (
    <AppRouteModal label={gt`Project memory`}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 shrink-0 items-center gap-2 border-b ps-5 pe-2">
          <BrainIcon className="size-4 text-muted-foreground" aria-hidden />
          <h1 className="font-medium text-sm">
            <T>Project memory</T>
          </h1>
          {project ? (
            <Select value={projectKey(project)} onValueChange={selectProject}>
              <SelectTrigger aria-label={gt`Memory project`} className="w-48" size="xs">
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
          <ProjectMemory
            key={projectKey(project)}
            environmentId={project.environmentId}
            projectId={project.id}
            startAdding={search.add === true}
          />
        ) : (
          <p className="p-6 text-muted-foreground text-sm">
            <T>Add a project to start its memory.</T>
          </p>
        )}
      </div>
    </AppRouteModal>
  );
}

function projectKey(project: { environmentId: EnvironmentId; id: ProjectId }) {
  return `${project.environmentId}:${project.id}`;
}

interface EntryDraft {
  readonly kind: MemoryKind;
  readonly title: string;
  readonly body: string;
  readonly tags: ReadonlyArray<string>;
}

function ProjectMemory({
  environmentId,
  projectId,
  startAdding,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly startAdding: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const query = useAtomValue(serverEnvironment.memoryLive({ environmentId, input: { projectId } }));
  const canEdit = useAtomValue(serverEnvironment.createMemoryEntry.permissionAtom(environmentId));
  const create = useAtomCommand(serverEnvironment.createMemoryEntry, {
    label: "memory entry create",
  });
  const update = useAtomCommand(serverEnvironment.updateMemoryEntry, {
    label: "memory entry update",
  });
  const remove = useAtomCommand(serverEnvironment.deleteMemoryEntry, {
    label: "memory entry delete",
  });
  const [mode, setMode] = useState<"view" | "add" | "edit">(startAdding ? "add" : "view");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [kind, setKind] = useState<MemoryKind | null>(null);

  const data = AsyncResult.getOrElse(query, () => null);
  if (data === null) {
    return (
      <p className="p-6 text-muted-foreground text-sm">
        {query._tag === "Failure" ? gt`Could not load the memory.` : gt`Loading memory…`}
      </p>
    );
  }
  const matching = filterMemoryEntries(data.entries, filter, null);
  const shown = kind === null ? matching : matching.filter((entry) => entry.kind === kind);
  const selected =
    shown.find((entry) => entry.id === selectedId) ?? (mode === "add" ? null : shown[0]) ?? null;

  const save = async (draft: EntryDraft) => {
    const result = await create({ environmentId, input: { projectId, ...draft } });
    if (result._tag !== "Success") return;
    setSelectedId(result.value.id);
    setMode("view");
  };
  const saveEdit = async (id: MemoryEntry["id"], draft: EntryDraft) => {
    const result = await update({ environmentId, input: { id, ...draft } });
    if (result._tag === "Success") setMode("view");
  };

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[20rem_1fr]">
      <aside className="flex min-h-0 flex-col border-e bg-muted/30">
        <div className="flex flex-col gap-2 p-3">
          <div className="flex gap-2">
            <Input
              size="sm"
              className="min-w-0 flex-1"
              type="search"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder={gt`Search memory…`}
              aria-label={gt`Search memory`}
            />
            {canEdit ? (
              <Button
                size="icon-sm"
                aria-label={gt`New entry`}
                onClick={() => {
                  setMode("add");
                  setSelectedId(null);
                }}
              >
                <PlusIcon />
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-1" role="group" aria-label={gt`Kind`}>
            <KindFilter active={kind === null} onClick={() => setKind(null)}>
              {gt`All ${{ count: matching.length }}`}
            </KindFilter>
            {MEMORY_KINDS.map((candidate) => {
              const count = matching.filter((entry) => entry.kind === candidate).length;
              return count === 0 && kind !== candidate ? null : (
                <KindFilter
                  key={candidate}
                  active={kind === candidate}
                  onClick={() => setKind(kind === candidate ? null : candidate)}
                >
                  {`${m(KIND_LABELS[candidate])} ${count}`}
                </KindFilter>
              );
            })}
          </div>
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col px-2 pb-3">
            {shown.length === 0 ? (
              <p className="px-2 py-6 text-center text-muted-foreground text-xs">
                {data.entries.length === 0 ? (
                  <T>
                    Nothing saved yet. Agents add entries as they learn the project, or add one
                    yourself.
                  </T>
                ) : (
                  <T>No entries match.</T>
                )}
              </p>
            ) : null}
            {MEMORY_KINDS.map((group) => {
              const entries = shown.filter((entry) => entry.kind === group);
              if (entries.length === 0) return null;
              return (
                <section key={group} className="flex flex-col">
                  <h3
                    className={cn(
                      "flex justify-between px-2 pt-3 pb-1 font-medium text-2xs",
                      KIND_TONES[group],
                    )}
                  >
                    <span>{m(KIND_LABELS[group])}</span>
                    <span className="text-muted-foreground tabular-nums">{entries.length}</span>
                  </h3>
                  {entries.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      aria-current={
                        selected?.id === entry.id && mode !== "add" ? "true" : undefined
                      }
                      onClick={() => {
                        setSelectedId(entry.id);
                        setMode("view");
                      }}
                      className={cn(
                        "flex flex-col gap-0.5 rounded-lg px-2 py-1.5 text-start hover:bg-accent",
                        selected?.id === entry.id &&
                          mode !== "add" &&
                          "bg-background shadow-xs/5 ring-1 ring-border",
                      )}
                    >
                      <span className="truncate font-medium text-sm">{entry.title}</span>
                      <span className="truncate text-muted-foreground text-xs">{entry.body}</span>
                    </button>
                  ))}
                </section>
              );
            })}
          </div>
        </ScrollArea>
      </aside>
      <ScrollArea className="min-h-0">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-6">
          {mode === "add" ? (
            <EntryForm
              initial={{ kind: kind ?? "architecture", title: "", body: "", tags: [] }}
              onSave={(draft) => void save(draft)}
              onCancel={() => setMode("view")}
            />
          ) : selected === null ? (
            <p className="text-muted-foreground text-sm">
              <T>
                What people and agents learned about this project. Agents search it before exploring
                the code, and save what was hard to find.
              </T>
            </p>
          ) : mode === "edit" ? (
            <EntryForm
              key={selected.id}
              initial={selected}
              onSave={(draft) => void saveEdit(selected.id, draft)}
              onCancel={() => setMode("view")}
            />
          ) : (
            <EntryView
              key={selected.id}
              entry={selected}
              canEdit={canEdit}
              onEdit={() => setMode("edit")}
              onDelete={() => {
                setSelectedId(null);
                void remove({ environmentId, input: { id: selected.id } });
              }}
            />
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

const KIND_TONES: Record<MemoryKind, string> = {
  architecture: "text-info-foreground",
  schema: "text-cyan-700 dark:text-cyan-300",
  api: "text-violet-600 dark:text-violet-300",
  convention: "text-muted-foreground",
  decision: "text-success-foreground",
  bug: "text-destructive-foreground",
};

function KindFilter({
  active,
  onClick,
  children,
}: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "h-6 rounded-md border px-2 text-xs",
        active
          ? "border-foreground bg-foreground text-background"
          : "bg-background text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function EntryView({
  entry,
  canEdit,
  onEdit,
  onDelete,
}: {
  readonly entry: MemoryEntry;
  readonly canEdit: boolean;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <article className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant={entry.kind === "bug" ? "warning" : "secondary"} size="sm">
          {m(KIND_LABELS[entry.kind])}
        </Badge>
        {entry.tags.map((tag) => (
          <Badge key={tag} variant="outline" size="sm">
            {tag}
          </Badge>
        ))}
        <div className="flex-1" />
        {canEdit ? (
          <>
            <Button size="compact" variant="outline" onClick={onEdit}>
              <PencilIcon />
              <T>Edit</T>
            </Button>
            <Menu>
              <MenuTrigger
                render={<Button size="icon-xs" variant="ghost-muted" />}
                aria-label={gt`Entry actions`}
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem variant="destructive" onClick={onDelete}>
                  <T>Delete</T>
                </MenuItem>
              </MenuPopup>
            </Menu>
          </>
        ) : null}
      </div>
      <h2 className="break-words font-semibold text-xl">{entry.title}</h2>
      <div className="whitespace-pre-wrap break-words rounded-xl border bg-card p-4 text-sm leading-relaxed">
        {entry.body}
      </div>
      <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
        {entry.createdBy === "agent" ? (
          <>
            <BotIcon className="size-3.5" aria-hidden />
            <T>Saved by an agent</T>
          </>
        ) : (
          <T>Saved by a person</T>
        )}
      </p>
    </article>
  );
}

function EntryForm({
  initial,
  onSave,
  onCancel,
}: {
  readonly initial: EntryDraft;
  readonly onSave: (draft: EntryDraft) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [kind, setKind] = useState<MemoryKind>(initial.kind);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget.elements;
    const title = (form.namedItem("title") as HTMLInputElement).value.trim();
    const body = (form.namedItem("body") as HTMLTextAreaElement).value.trim();
    const tags = parseTags((form.namedItem("tags") as HTMLInputElement).value);
    if (title === "" || body === "") return;
    onSave({ kind, title, body, tags });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <div className="flex gap-2">
        <Select value={kind} onValueChange={(value) => value && setKind(value as MemoryKind)}>
          <SelectTrigger aria-label={gt`Kind`} className="w-40" size="sm">
            <SelectValue>{m(KIND_LABELS[kind])}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {MEMORY_KINDS.map((candidate) => (
              <SelectItem key={candidate} value={candidate} label={m(KIND_LABELS[candidate])}>
                {m(KIND_LABELS[candidate])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <Input
          name="title"
          size="sm"
          className="flex-1"
          required
          defaultValue={initial.title}
          maxLength={MEMORY_TITLE_MAX}
          placeholder={gt`What it is about`}
          aria-label={gt`Title`}
          autoFocus
        />
      </div>
      <Textarea
        name="body"
        required
        className="min-h-48"
        defaultValue={initial.body}
        maxLength={MEMORY_BODY_MAX}
        placeholder={gt`The fact, decision or workaround, with file paths where useful`}
        aria-label={gt`Details`}
      />
      <Input
        name="tags"
        size="sm"
        defaultValue={initial.tags.join(", ")}
        placeholder={gt`Tags, separated by commas`}
        aria-label={gt`Tags`}
      />
      <div className="flex justify-end gap-1">
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" size="sm">
          <T>Save</T>
        </Button>
      </div>
    </form>
  );
}
