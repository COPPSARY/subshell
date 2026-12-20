import type { BoardColumn, BoardRole } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";
import { EyeIcon, FlaskConicalIcon, HammerIcon, type LucideIcon, MapIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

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

const COLUMN_DOTS: Record<BoardColumn, string> = {
  ideas: "bg-muted-foreground/50",
  todo: "bg-info",
  in_progress: "bg-warning",
  review: "bg-violet-500",
  done: "bg-success",
};

const ROLE_ICONS: Record<BoardRole, LucideIcon> = {
  planner: MapIcon,
  builder: HammerIcon,
  tester: FlaskConicalIcon,
  reviewer: EyeIcon,
};

const ROLE_TONES: Record<BoardRole, string> = {
  planner: "text-violet-600 dark:text-violet-300",
  builder: "text-info-foreground",
  tester: "text-warning-foreground",
  reviewer: "text-success-foreground",
};

export function ColumnDot({ column }: { readonly column: BoardColumn }) {
  return <span aria-hidden className={cn("size-2 shrink-0 rounded-full", COLUMN_DOTS[column])} />;
}

const CHIP_TONES = {
  neutral: "border-border bg-muted/60 text-muted-foreground",
  success: "border-success/30 bg-success/8 text-success-foreground",
  danger: "border-destructive/30 bg-destructive/8 text-destructive-foreground",
} as const;

/** A small label on a card: its issue, role, readiness or what it waits on. */
export function Chip({
  tone = "neutral",
  className,
  children,
}: {
  readonly tone?: keyof typeof CHIP_TONES;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-5 max-w-full items-center gap-1 truncate whitespace-nowrap rounded-md border px-1.5 text-2xs [&_svg]:size-3 [&_svg]:shrink-0",
        CHIP_TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function RoleChip({ role }: { readonly role: BoardRole }) {
  const m = useMessages();
  const Icon = ROLE_ICONS[role];
  return (
    <Chip className={ROLE_TONES[role]}>
      <Icon aria-hidden />
      {m(ROLE_LABELS[role])}
    </Chip>
  );
}

/** Someone's picture, or their initial on a colour picked from their name. */
export function PersonAvatar({
  name,
  avatarUrl,
  size = "sm",
}: {
  readonly name: string;
  readonly avatarUrl: string | null;
  readonly size?: "sm" | "md";
}) {
  const box = size === "sm" ? "size-4.5 text-3xs" : "size-6 text-2xs";
  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt=""
        referrerPolicy="no-referrer"
        className={cn("shrink-0 rounded-full", box)}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full font-semibold text-white",
        box,
        AVATAR_COLOURS[hashOf(name) % AVATAR_COLOURS.length],
      )}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

const AVATAR_COLOURS = [
  "bg-indigo-500",
  "bg-sky-500",
  "bg-orange-500",
  "bg-emerald-500",
  "bg-rose-500",
  "bg-violet-500",
];

function hashOf(text: string) {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash;
}
