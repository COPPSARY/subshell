import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { resolveThreadStatusPill } from "~/components/Sidebar.logic";
import { cn } from "~/lib/utils";
import { useQuietThreadShell } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";

/** The live status of a thread on this machine, opening it on click. */
export function ThreadStatusLink({
  environmentId,
  threadId,
  prefix,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly prefix?: string;
}) {
  const m = useMessages();
  const gt = useGT();
  const navigate = useNavigate();
  const ref = scopeThreadRef(environmentId, threadId as ThreadId);
  const thread = useQuietThreadShell(ref);
  if (thread === null) {
    return <span>{prefix ? `${prefix} · ${gt`Not started`}` : gt`Not started`}</span>;
  }
  const pill = resolveThreadStatusPill({ thread });
  const label = pill ? m(pill.label) : gt`Idle`;
  return (
    <button
      type="button"
      className={cn(
        "inline-flex max-w-40 items-center gap-1.5 truncate rounded-sm hover:underline",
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
      <span className="truncate">{prefix ? `${prefix} · ${label}` : label}</span>
    </button>
  );
}
