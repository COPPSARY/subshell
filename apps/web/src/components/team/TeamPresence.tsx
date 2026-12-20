import { useGT } from "gt-react";

import { PersonAvatar } from "~/components/board/boardPresentation";
import { cn } from "~/lib/utils";

import { type MemberPresence, memberName, type PresenceStatus } from "./team.logic";

const STATUS_DOTS: Record<PresenceStatus, string> = {
  working: "bg-sky-500 dark:bg-sky-300/80",
  waiting: "bg-amber-500 dark:bg-amber-300/90",
  failed: "bg-red-500 dark:bg-red-300/90",
  done: "bg-emerald-500 dark:bg-emerald-300/90",
  claimed: "bg-muted-foreground",
  idle: "bg-muted-foreground/40",
};

export function PresenceDot({ status }: { readonly status: PresenceStatus }) {
  return <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOTS[status])} />;
}

/** What a member is doing, in a few words: "Working on Stripe checkout". */
export function usePresenceText() {
  const gt = useGT();
  return ({ status, card }: Pick<MemberPresence, "status" | "card">) => {
    const title = card?.title ?? "";
    switch (status) {
      case "working":
        return gt`Working on ${{ card: title }}`;
      case "waiting":
        return gt`Needs input on ${{ card: title }}`;
      case "failed":
        return gt`Agent failed on ${{ card: title }}`;
      case "done":
        return gt`Finished ${{ card: title }}`;
      case "claimed":
        return gt`Claimed ${{ card: title }}`;
      case "idle":
        return gt`Idle`;
    }
  };
}

/** One teammate in the strip above a team board. */
export function PresencePill({
  presence,
  isMe,
}: {
  readonly presence: MemberPresence;
  readonly isMe: boolean;
}) {
  const gt = useGT();
  const describe = usePresenceText();
  const name = memberName(presence.member);
  return (
    <span className="inline-flex h-7 min-w-0 max-w-80 shrink-0 items-center gap-1.5 rounded-full border bg-background ps-1 pe-2.5 text-xs">
      <PersonAvatar name={name} avatarUrl={presence.member.avatar_url} />
      <span className="shrink-0 font-medium">{isMe ? gt`You` : name}</span>
      <span className="truncate text-muted-foreground">{describe(presence)}</span>
      <PresenceDot status={presence.status} />
    </span>
  );
}
