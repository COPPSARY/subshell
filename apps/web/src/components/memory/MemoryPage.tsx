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
import { BotIcon, BrainIcon, EllipsisIcon, PlusIcon } from "lucide-react";
import { type FormEvent, useState } from "react";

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

const ALL_KINDS = "all";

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
  const [adding, setAdding] = useState(startAdding);
  const [editingId, setEditingId] = useState<string | null>(null);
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
  const shown = filterMemoryEntries(data.entries, filter, kind);

  const save = async (draft: EntryDraft) => {
    const result = await create({ environmentId, input: { projectId, ...draft } });
    if (result._tag === "Success") setAdding(false);
  };
  const saveEdit = async (id: MemoryEntry["id"], draft: EntryDraft) => {
    const result = await update({ environmentId, input: { id, ...draft } });
    if (result._tag === "Success") setEditingId(null);
  };

  return (
    <ScrollArea className="min-h-0 flex-1" scrollbarGutter>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 p-4">
        <p className="text-muted-foreground text-xs">
          <T>
            What people and agents learned about this project. Agents search it before exploring the
            code, and save what was hard to find.
          </T>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            size="sm"
            className="min-w-48 flex-1"
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={gt`Search memory…`}
            aria-label={gt`Search memory`}
          />
          <Select
            value={kind ?? ALL_KINDS}
            onValueChange={(value) =>
              setKind(value === null || value === ALL_KINDS ? null : (value as MemoryKind))
            }
          >
            <SelectTrigger aria-label={gt`Kind`} className="w-36" size="sm">
              <SelectValue>{kind === null ? gt`All kinds` : m(KIND_LABELS[kind])}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value={ALL_KINDS} label={gt`All kinds`}>
                <T>All kinds</T>
              </SelectItem>
              {MEMORY_KINDS.map((candidate) => (
                <SelectItem key={candidate} value={candidate} label={m(KIND_LABELS[candidate])}>
                  {m(KIND_LABELS[candidate])}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          {canEdit && !adding ? (
            <Button size="sm" onClick={() => setAdding(true)}>
              <PlusIcon />
              <T>New entry</T>
            </Button>
          ) : null}
        </div>
        {adding ? (
          <EntryForm
            initial={{ kind: kind ?? "architecture", title: "", body: "", tags: [] }}
            onSave={(draft) => void save(draft)}
            onCancel={() => setAdding(false)}
          />
        ) : null}
        {shown.length === 0 && !adding ? (
          <p className="py-8 text-center text-muted-foreground text-sm">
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
        {shown.map((entry) =>
          editingId === entry.id ? (
            <EntryForm
              key={entry.id}
              initial={entry}
              onSave={(draft) => void saveEdit(entry.id, draft)}
              onCancel={() => setEditingId(null)}
            />
          ) : (
            <EntryView
              key={entry.id}
              entry={entry}
              canEdit={canEdit}
              onEdit={() => setEditingId(entry.id)}
              onDelete={() => void remove({ environmentId, input: { id: entry.id } })}
            />
          ),
        )}
      </div>
    </ScrollArea>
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
  const [expanded, setExpanded] = useState(false);
  return (
    <article className="flex flex-col gap-1.5 rounded-lg border bg-background p-3 shadow-xs/5">
      <div className="flex items-start gap-2">
        <Badge variant={entry.kind === "bug" ? "warning" : "secondary"} size="sm">
          {m(KIND_LABELS[entry.kind])}
        </Badge>
        <h2 className="min-w-0 flex-1 break-words font-medium text-sm">{entry.title}</h2>
        {canEdit ? (
          <Menu>
            <MenuTrigger
              render={<Button size="icon-xs" variant="ghost-muted" />}
              aria-label={gt`Entry actions`}
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={onEdit}>
                <T>Edit</T>
              </MenuItem>
              <MenuItem variant="destructive" onClick={onDelete}>
                <T>Delete</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        ) : null}
      </div>
      <button
        type="button"
        className="text-start"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <span
          className={
            expanded
              ? "block whitespace-pre-wrap break-words text-muted-foreground text-xs"
              : "line-clamp-3 whitespace-pre-wrap break-words text-muted-foreground text-xs"
          }
        >
          {entry.body}
        </span>
      </button>
      {entry.tags.length > 0 || entry.createdBy === "agent" ? (
        <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-xs">
          {entry.tags.map((tag) => (
            <Badge key={tag} variant="outline" size="sm">
              {tag}
            </Badge>
          ))}
          <div className="flex-1" />
          {entry.createdBy === "agent" ? (
            <span className="inline-flex items-center gap-1">
              <BotIcon className="size-3" aria-hidden />
              <T>Agent</T>
            </span>
          ) : null}
        </div>
      ) : null}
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
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-lg border bg-background p-3">
      <div className="flex gap-2">
        <Select value={kind} onValueChange={(value) => value && setKind(value as MemoryKind)}>
          <SelectTrigger aria-label={gt`Kind`} className="w-36" size="sm">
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
        <Button type="button" size="compact" variant="ghost" onClick={onCancel}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" size="compact">
          <T>Save</T>
        </Button>
      </div>
    </form>
  );
}
