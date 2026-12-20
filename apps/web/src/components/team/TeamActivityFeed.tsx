import { T, useGT, useMessages, Var } from "gt-react";
import type { ReactNode } from "react";

import { COLUMN_LABELS, PersonAvatar } from "~/components/board/boardPresentation";
import { ScrollArea } from "~/components/ui/scroll-area";
import { useNowMinute } from "~/hooks/useNowMinute";
import type { TeamActivity, TeamMember } from "~/team/teamClient";
import { formatRelativeTimeLabel } from "~/timestampFormat";

import { memberName } from "./team.logic";

/** A team's recent activity, newest first, grouped by day. */
export function TeamActivityFeed({
  events,
  loading,
  members,
  userId,
  showBoard,
}: {
  readonly events: ReadonlyArray<TeamActivity>;
  readonly loading: boolean;
  readonly members: ReadonlyArray<TeamMember>;
  readonly userId: string;
  /** Name the board on each line, for feeds that mix several boards. */
  readonly showBoard: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const byUser = new Map(members.map((member) => [member.user_id, member]));
  const today = new Date(now).toDateString();
  const yesterday = new Date(now - 24 * 60 * 60 * 1000).toDateString();

  if (events.length === 0) {
    return (
      <p className="px-4 py-6 text-muted-foreground text-xs">
        {loading ? (
          <T>Loading activity…</T>
        ) : (
          <T>Nothing yet. Claims, agent progress and moves on the team's boards show up here.</T>
        )}
      </p>
    );
  }

  const days: { label: string; events: TeamActivity[] }[] = [];
  for (const event of events) {
    const day = new Date(event.created_at).toDateString();
    const label =
      day === today
        ? gt`Today`
        : day === yesterday
          ? gt`Yesterday`
          : new Date(event.created_at).toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
            });
    const last = days.at(-1);
    if (last?.label === label) last.events.push(event);
    else days.push({ label, events: [event] });
  }

  return (
    <ScrollArea className="min-h-0 flex-1">
      <ol className="flex flex-col pb-3">
        {days.map((day) => (
          <li key={day.label}>
            <h3 className="px-4 pt-3 pb-1 font-medium text-2xs text-muted-foreground uppercase tracking-wide">
              {day.label}
            </h3>
            <ol>
              {day.events.map((event) => {
                const member = event.actor ? byUser.get(event.actor) : undefined;
                const name = member ? memberName(member) : (event.actor_name ?? gt`Someone`);
                return (
                  <li key={event.id} className="flex gap-2.5 px-4 py-2 text-xs leading-relaxed">
                    <span className="mt-0.5">
                      <PersonAvatar name={name} avatarUrl={member?.avatar_url ?? null} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="break-words">
                        <ActivityLine
                          event={event}
                          name={name}
                          mine={event.actor === userId}
                          column={event.board_column ? m(COLUMN_LABELS[event.board_column]) : ""}
                        />
                      </p>
                      <p className="text-2xs text-muted-foreground">
                        {showBoard && event.repo_key
                          ? `${shortRepo(event.repo_key)} · ${formatRelativeTimeLabel(event.created_at, now, m)}`
                          : formatRelativeTimeLabel(event.created_at, now, m)}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </li>
        ))}
      </ol>
    </ScrollArea>
  );
}

function shortRepo(repoKey: string) {
  return repoKey.split("/").slice(-2).join("/");
}

function ActivityLine({
  event,
  name,
  mine,
  column,
}: {
  readonly event: TeamActivity;
  readonly name: string;
  readonly mine: boolean;
  readonly column: string;
}): ReactNode {
  const who = <strong className="font-medium">{name}</strong>;
  const card = <strong className="font-medium">{event.card_title ?? ""}</strong>;
  switch (event.kind) {
    case "card_added":
      return mine ? (
        <T>
          You added <Var>{card}</Var>
        </T>
      ) : (
        <T>
          <Var>{who}</Var> added <Var>{card}</Var>
        </T>
      );
    case "card_moved":
      return mine ? (
        <T>
          You moved <Var>{card}</Var> to <Var>{column}</Var>
        </T>
      ) : (
        <T>
          <Var>{who}</Var> moved <Var>{card}</Var> to <Var>{column}</Var>
        </T>
      );
    case "card_claimed":
      return mine ? (
        <T>
          You claimed <Var>{card}</Var>
        </T>
      ) : (
        <T>
          <Var>{who}</Var> claimed <Var>{card}</Var>
        </T>
      );
    case "card_released":
      return mine ? (
        <T>
          You released <Var>{card}</Var>
        </T>
      ) : (
        <T>
          <Var>{who}</Var> released <Var>{card}</Var>
        </T>
      );
    case "card_deleted":
      return mine ? (
        <T>
          You deleted <Var>{card}</Var>
        </T>
      ) : (
        <T>
          <Var>{who}</Var> deleted <Var>{card}</Var>
        </T>
      );
    case "agent_working":
      return mine ? (
        <T>
          Your agent started on <Var>{card}</Var>
        </T>
      ) : (
        <T>
          <Var>{who}</Var>'s agent started on <Var>{card}</Var>
        </T>
      );
    case "agent_waiting":
      return mine ? (
        <T>
          Your agent needs input on <Var>{card}</Var>
        </T>
      ) : (
        <T>
          <Var>{who}</Var>'s agent needs input on <Var>{card}</Var>
        </T>
      );
    case "agent_failed":
      return mine ? (
        <T>
          Your agent failed on <Var>{card}</Var>
        </T>
      ) : (
        <T>
          <Var>{who}</Var>'s agent failed on <Var>{card}</Var>
        </T>
      );
    case "agent_done":
      return mine ? (
        <T>
          Your agent finished <Var>{card}</Var>
        </T>
      ) : (
        <T>
          <Var>{who}</Var>'s agent finished <Var>{card}</Var>
        </T>
      );
    case "member_joined":
      return mine ? (
        <T>You joined the team</T>
      ) : (
        <T>
          <Var>{who}</Var> joined the team
        </T>
      );
    case "member_left":
      return mine ? (
        <T>You left the team</T>
      ) : (
        <T>
          <Var>{who}</Var> left the team
        </T>
      );
  }
}
