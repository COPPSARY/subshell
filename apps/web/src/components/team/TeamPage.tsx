import { repositoryGroupingKeyOf } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { KanbanIcon, MailIcon, PlusIcon, UserPlusIcon, UsersIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";

import { AppRouteModal, AppRouteModalClose } from "~/components/AppRouteModal";
import { PersonAvatar } from "~/components/board/boardPresentation";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { ScrollArea } from "~/components/ui/scroll-area";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { useCloudAuth } from "~/cloud/CloudAuthProvider";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { useProjects } from "~/state/entities";
import type { Team, TeamClient, TeamInvite, TeamMember } from "~/team/teamClient";
import {
  teamActions,
  useTeamActivity,
  useTeamCards,
  useTeamSession,
  useTeams,
} from "~/team/teamState";

import { boardSummaries, memberName, memberPresence, teamStats } from "./team.logic";
import { TeamActivityFeed } from "./TeamActivityFeed";
import { PresenceDot, usePresenceText } from "./TeamPresence";

type Pane =
  | { readonly kind: "team"; readonly id: string }
  | { readonly kind: "invites" | "create" };

type Run = (work: Promise<unknown>) => Promise<void>;

export function TeamPage() {
  const gt = useGT();
  const auth = useCloudAuth();
  const session = useTeamSession();
  const teams = useTeams(session);
  const search = useSearch({ from: "/_chat/team" });
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Pane | null>(
    search.team ? { kind: "team", id: search.team } : null,
  );
  const myEmail = auth.user?.email?.toLowerCase() ?? null;

  const run: Run = async (work) => {
    try {
      await work;
      setError(null);
      teams.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const myTeams = session
    ? teams.teams.filter((team) =>
        teams.members.some(
          (member) => member.team_id === team.id && member.user_id === session.userId,
        ),
      )
    : [];
  const myInvites = teams.invites.filter((invite) => invite.email === myEmail);
  // A team that was left or deleted falls back to the first one still there.
  const pane: Pane =
    picked?.kind === "team" && myTeams.some((team) => team.id === picked.id)
      ? picked
      : picked && picked.kind !== "team"
        ? picked
        : myTeams[0]
          ? { kind: "team", id: myTeams[0].id }
          : myInvites.length > 0
            ? { kind: "invites" }
            : { kind: "create" };
  const team = pane.kind === "team" ? myTeams.find((candidate) => candidate.id === pane.id) : null;

  return (
    <AppRouteModal label={gt`Teams`}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 shrink-0 items-center gap-2 border-b ps-5 pe-2">
          <UsersIcon className="size-4 text-muted-foreground" aria-hidden />
          <h1 className="font-medium text-sm">
            <T>Teams</T>
          </h1>
          <div className="flex-1" />
          <AppRouteModalClose />
        </header>
        {!session ? (
          <SignedOut signIn={() => void auth.signIn({ returnTo: "/team" })} />
        ) : (
          <div className="flex min-h-0 flex-1">
            <nav
              aria-label={gt`Your teams`}
              className="flex w-60 shrink-0 flex-col gap-0.5 border-e bg-muted/30 p-2"
            >
              <p className="px-2 pt-2 pb-1 font-medium text-muted-foreground text-xs">
                <T>Your teams</T>
              </p>
              {teams.status === "loading" ? (
                <p className="px-2 py-1 text-muted-foreground text-xs">
                  <T>Loading teams…</T>
                </p>
              ) : null}
              {myTeams.map((candidate) => (
                <NavButton
                  key={candidate.id}
                  active={pane.kind === "team" && pane.id === candidate.id}
                  onClick={() => setPicked({ kind: "team", id: candidate.id })}
                >
                  <TeamMark name={candidate.name} />
                  <span className="min-w-0 flex-1 truncate">{candidate.name}</span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {teams.members.filter((member) => member.team_id === candidate.id).length}
                  </span>
                </NavButton>
              ))}
              <NavButton
                active={pane.kind === "create"}
                onClick={() => setPicked({ kind: "create" })}
              >
                <PlusIcon className="size-4 text-muted-foreground" aria-hidden />
                <span className="text-muted-foreground">
                  <T>Create team</T>
                </span>
              </NavButton>
              {myInvites.length > 0 ? (
                <>
                  <p className="px-2 pt-4 pb-1 font-medium text-muted-foreground text-xs">
                    <T>Invitations</T>
                  </p>
                  <NavButton
                    active={pane.kind === "invites"}
                    onClick={() => setPicked({ kind: "invites" })}
                  >
                    <MailIcon className="size-4 text-muted-foreground" aria-hidden />
                    <span className="flex-1">
                      <T>Waiting for you</T>
                    </span>
                    <span className="rounded-full bg-primary px-1.5 font-medium text-2xs text-primary-foreground tabular-nums">
                      {myInvites.length}
                    </span>
                  </NavButton>
                </>
              ) : null}
            </nav>
            <div className="flex min-w-0 flex-1 flex-col">
              {error || teams.status === "error" ? (
                <p role="alert" className="px-6 pt-4 text-destructive-foreground text-sm">
                  {error ?? gt`Could not load your teams: ${{ reason: teams.error ?? "" }}`}
                </p>
              ) : null}
              {team ? (
                <TeamView
                  key={team.id}
                  api={session.api}
                  team={team}
                  userId={session.userId}
                  members={teams.members.filter((member) => member.team_id === team.id)}
                  invites={teams.invites.filter(
                    (invite) => invite.team_id === team.id && invite.email !== myEmail,
                  )}
                  run={run}
                />
              ) : pane.kind === "invites" ? (
                <InvitesView
                  invites={myInvites}
                  teams={teams.teams}
                  onAccept={(invite) => void run(teamActions.acceptInvite(session.api, invite.id))}
                  onDecline={(invite) =>
                    void run(teamActions.withdrawInvite(session.api, invite.id))
                  }
                />
              ) : (
                <CreateTeamView
                  onCreate={(name) =>
                    void run(
                      teamActions.createTeam(session.api, name).then((id) => {
                        setPicked({ kind: "team", id });
                      }),
                    )
                  }
                />
              )}
            </div>
          </div>
        )}
      </div>
    </AppRouteModal>
  );
}

function NavButton({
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
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      className={cn(
        "flex h-9 items-center gap-2.5 rounded-lg px-2 text-start text-sm hover:bg-accent",
        active && "bg-background shadow-xs/5 ring-1 ring-border",
      )}
    >
      {children}
    </button>
  );
}

function TeamMark({ name, large = false }: { readonly name: string; readonly large?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-md bg-primary font-semibold text-primary-foreground",
        large ? "size-9 text-base" : "size-5 text-3xs",
      )}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function SignedOut({ signIn }: { readonly signIn: () => void }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-start gap-3 p-8">
      <p className="text-muted-foreground text-sm">
        <T>
          A team shares one board per repository. Everyone works in their own copy of the repo and
          sends cards to their own agents; teammates see who took a card and how their agent is
          doing. Code and chats never leave your machine.
        </T>
      </p>
      <p className="text-muted-foreground text-sm">
        <T>Sign in to SubShell Connect to create a team or accept an invitation.</T>
      </p>
      <Button size="sm" onClick={signIn}>
        <T>Sign in</T>
      </Button>
    </div>
  );
}

function CreateTeamView({ onCreate }: { readonly onCreate: (name: string) => void }) {
  const gt = useGT();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem("name") as HTMLInputElement;
    const name = input.value.trim();
    if (name === "") return;
    input.value = "";
    onCreate(name.slice(0, 80));
  };
  return (
    <div className="flex max-w-xl flex-col gap-4 p-8">
      <h2 className="font-semibold text-lg">
        <T>Create a team</T>
      </h2>
      <p className="text-muted-foreground text-sm">
        <T>
          A team shares one board per repository. Everyone works in their own copy of the repo and
          sends cards to their own agents; teammates see who took a card and how their agent is
          doing. Code and chats never leave your machine.
        </T>
      </p>
      <form onSubmit={submit} className="flex items-center gap-2">
        <Input
          name="name"
          size="sm"
          maxLength={80}
          autoFocus
          placeholder={gt`New team name`}
          aria-label={gt`New team name`}
        />
        <Button type="submit" size="sm">
          <T>Create team</T>
        </Button>
      </form>
    </div>
  );
}

function InvitesView({
  invites,
  teams,
  onAccept,
  onDecline,
}: {
  readonly invites: ReadonlyArray<TeamInvite>;
  readonly teams: ReadonlyArray<Team>;
  readonly onAccept: (invite: TeamInvite) => void;
  readonly onDecline: (invite: TeamInvite) => void;
}) {
  const gt = useGT();
  return (
    <div className="flex max-w-xl flex-col gap-3 p-8">
      <h2 className="font-semibold text-lg">
        <T>Invitations</T>
      </h2>
      <div className="overflow-hidden rounded-xl border">
        {invites.map((invite) => {
          const teamName = teams.find((team) => team.id === invite.team_id)?.name;
          return (
            <div
              key={invite.id}
              className="flex items-center gap-3 border-b p-3 text-sm last:border-b-0"
            >
              <TeamMark name={teamName ?? "?"} />
              <span className="min-w-0 flex-1 truncate">
                {gt`You're invited to ${{ team: teamName ?? invite.team_id }}`}
              </span>
              <Button size="compact" variant="ghost" onClick={() => onDecline(invite)}>
                <T>Decline</T>
              </Button>
              <Button size="compact" onClick={() => onAccept(invite)}>
                <T>Join</T>
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

type Tab = "overview" | "members" | "settings";

function TeamView({
  api,
  team,
  userId,
  members,
  invites,
  run,
}: {
  readonly api: TeamClient;
  readonly team: Team;
  readonly userId: string;
  readonly members: ReadonlyArray<TeamMember>;
  readonly invites: ReadonlyArray<TeamInvite>;
  readonly run: Run;
}) {
  const gt = useGT();
  const [tab, setTab] = useState<Tab>("overview");
  const cards = useTeamCards(api, team.id);
  const activity = useTeamActivity(api, team.id);
  const isOwner = members.some((member) => member.user_id === userId && member.role === "owner");
  const boards = boardSummaries(cards.cards);

  return (
    <div className="flex min-h-0 flex-1">
      <ScrollArea className="min-h-0 min-w-0 flex-1">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-6">
          <div className="flex items-center gap-3">
            <TeamMark name={team.name} large />
            <div className="min-w-0 flex-1">
              <h2 className="truncate font-semibold text-lg">{team.name}</h2>
              <p className="text-muted-foreground text-xs">
                {isOwner
                  ? gt`You own this team · ${{ members: members.length }} members · ${{ boards: boards.length }} boards`
                  : gt`Member · ${{ members: members.length }} members · ${{ boards: boards.length }} boards`}
              </p>
            </div>
            {isOwner ? (
              <Button size="sm" variant="outline" onClick={() => setTab("members")}>
                <UserPlusIcon />
                <T>Invite</T>
              </Button>
            ) : null}
          </div>
          <ToggleGroup
            aria-label={gt`Team section`}
            value={[tab]}
            onValueChange={(next) => {
              const value = next[0];
              if (value === "overview" || value === "members" || value === "settings") {
                setTab(value);
              }
            }}
          >
            <Toggle value="overview">
              <T>Overview</T>
            </Toggle>
            <Toggle value="members">
              <T>Members</T>
            </Toggle>
            <Toggle value="settings">
              <T>Settings</T>
            </Toggle>
          </ToggleGroup>
          {tab === "overview" ? (
            <Overview
              team={team}
              members={members}
              userId={userId}
              cards={cards.cards}
              loading={cards.status === "loading"}
            />
          ) : tab === "members" ? (
            <MembersTab
              api={api}
              team={team}
              userId={userId}
              isOwner={isOwner}
              members={members}
              invites={invites}
              run={run}
            />
          ) : (
            <SettingsTab api={api} team={team} userId={userId} isOwner={isOwner} run={run} />
          )}
        </div>
      </ScrollArea>
      <aside aria-label={gt`Team activity`} className="flex w-80 shrink-0 flex-col border-s">
        <h3 className="flex h-10 shrink-0 items-center px-4 font-medium text-sm">
          <T>Activity</T>
        </h3>
        <TeamActivityFeed
          events={activity.events}
          loading={activity.status === "loading"}
          members={members}
          userId={userId}
          showBoard={boards.length > 1}
        />
      </aside>
    </div>
  );
}

function Overview({
  team,
  members,
  userId,
  cards,
  loading,
}: {
  readonly team: Team;
  readonly members: ReadonlyArray<TeamMember>;
  readonly userId: string;
  readonly cards: Parameters<typeof teamStats>[0];
  readonly loading: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const describe = usePresenceText();
  const projects = useProjects().filter((project) => !project.archivedAt && !project.isScratch);
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const stats = teamStats(cards, now);
  const boards = boardSummaries(cards);
  const presence = memberPresence(members, cards);
  const localProject = (repoKey: string) =>
    projects.find(
      (project) =>
        project.repositoryIdentity !== null &&
        project.repositoryIdentity !== undefined &&
        repositoryGroupingKeyOf(project.repositoryIdentity) === repoKey,
    );

  return (
    <>
      <div className="grid grid-cols-3 gap-3">
        <Stat value={stats.working} dot="working" label={gt`Agents working now`} />
        <Stat value={stats.finishedThisWeek} dot="done" label={gt`Cards finished this week`} />
        <Stat value={stats.waiting} dot="waiting" label={gt`Waiting on a person`} />
      </div>
      <section className="flex flex-col gap-2">
        <h3 className="font-medium text-sm">
          <T>Boards</T>
        </h3>
        {boards.length === 0 ? (
          <p className="rounded-xl border border-dashed p-4 text-muted-foreground text-sm">
            {loading ? (
              <T>Loading boards…</T>
            ) : (
              <T>No cards yet. Open a project's board, pick this team, and add the first card.</T>
            )}
          </p>
        ) : (
          <div className="overflow-hidden rounded-xl border bg-card">
            {boards.map((board) => {
              const project = localProject(board.repoKey);
              return (
                <div
                  key={board.repoKey}
                  className="flex items-center gap-3 border-b px-3 py-2.5 last:border-b-0"
                >
                  <KanbanIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{board.repoKey}</p>
                    <p className="text-muted-foreground text-xs">
                      {gt`${{ cards: board.total }} cards · ${{ running: board.counts.in_progress }} in progress`}
                    </p>
                  </div>
                  <ProgressBar counts={board.counts} total={board.total} />
                  {project === undefined ? (
                    <span className="text-muted-foreground text-xs">
                      <T>Not on this computer</T>
                    </span>
                  ) : (
                    <Button
                      size="compact"
                      variant="ghost"
                      onClick={() =>
                        void navigate({
                          to: "/board",
                          search: {
                            environmentId: project.environmentId,
                            projectId: project.id,
                            team: team.id,
                          },
                        })
                      }
                    >
                      {gt({ context: "button, opens a board" })`Open`}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="font-medium text-sm">
          <T>People</T>
        </h3>
        <div className="overflow-hidden rounded-xl border bg-card">
          {presence.map((entry) => (
            <div
              key={entry.member.user_id}
              className="flex items-center gap-3 border-b px-3 py-2.5 last:border-b-0"
            >
              <PersonAvatar
                name={memberName(entry.member)}
                avatarUrl={entry.member.avatar_url}
                size="md"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">
                  {memberName(entry.member)}
                  <span className="text-muted-foreground">
                    {entry.member.user_id === userId ? ` ${gt`(you)`}` : ""}
                    {` · ${entry.member.role === "owner" ? gt`Owner` : gt`Member`}`}
                  </span>
                </p>
                <p className="truncate text-muted-foreground text-xs">{describe(entry)}</p>
              </div>
              <PresenceDot status={entry.status} />
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function Stat({
  value,
  dot,
  label,
}: {
  readonly value: number;
  readonly dot: "working" | "done" | "waiting";
  readonly label: string;
}) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border bg-card px-4 py-3">
      <span className="font-semibold text-2xl tabular-nums">{value}</span>
      <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
        <PresenceDot status={dot} />
        {label}
      </span>
    </div>
  );
}

const BAR_COLOURS = {
  ideas: "bg-muted-foreground/40",
  todo: "bg-info",
  in_progress: "bg-warning",
  review: "bg-violet-500",
  done: "bg-success",
} as const;

function ProgressBar({
  counts,
  total,
}: {
  readonly counts: Readonly<Record<keyof typeof BAR_COLOURS, number>>;
  readonly total: number;
}) {
  return (
    <span aria-hidden className="flex h-1.5 w-32 shrink-0 overflow-hidden rounded-full bg-muted">
      {(Object.keys(BAR_COLOURS) as Array<keyof typeof BAR_COLOURS>).map((column) =>
        counts[column] > 0 ? (
          <span
            key={column}
            className={BAR_COLOURS[column]}
            style={{ width: `${(counts[column] / total) * 100}%` }}
          />
        ) : null,
      )}
    </span>
  );
}

function MembersTab({
  api,
  team,
  userId,
  isOwner,
  members,
  invites,
  run,
}: {
  readonly api: TeamClient;
  readonly team: Team;
  readonly userId: string;
  readonly isOwner: boolean;
  readonly members: ReadonlyArray<TeamMember>;
  readonly invites: ReadonlyArray<TeamInvite>;
  readonly run: Run;
}) {
  const gt = useGT();
  const invite = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem("email") as HTMLInputElement;
    const email = input.value.trim();
    if (email === "") return;
    input.value = "";
    void run(teamActions.invite(api, team.id, email));
  };
  return (
    <>
      {isOwner ? (
        <section className="flex flex-col gap-2">
          <h3 className="font-medium text-sm">
            <T>Invite someone</T>
          </h3>
          <form onSubmit={invite} className="flex items-center gap-2">
            <Input
              name="email"
              type="email"
              size="sm"
              placeholder={gt`teammate@example.com`}
              aria-label={gt`Invite by email`}
            />
            <Button type="submit" size="sm">
              <T>Invite</T>
            </Button>
          </form>
          <p className="text-muted-foreground text-xs">
            <T>
              They join by signing in to SubShell Connect with that Google address and opening
              Teams.
            </T>
          </p>
        </section>
      ) : null}
      <section className="flex flex-col gap-2">
        <h3 className="font-medium text-sm">
          <T>Members</T>
        </h3>
        <div className="overflow-hidden rounded-xl border bg-card">
          {members.map((member) => (
            <div
              key={member.user_id}
              className="flex items-center gap-3 border-b px-3 py-2.5 text-sm last:border-b-0"
            >
              <PersonAvatar name={memberName(member)} avatarUrl={member.avatar_url} size="md" />
              <div className="min-w-0 flex-1">
                <p className="truncate">
                  {memberName(member)}
                  {member.user_id === userId ? (
                    <span className="text-muted-foreground">{` ${gt`(you)`}`}</span>
                  ) : null}
                </p>
                {member.email && member.display_name ? (
                  <p className="truncate text-muted-foreground text-xs">{member.email}</p>
                ) : null}
              </div>
              <span className="text-muted-foreground text-xs">
                {member.role === "owner" ? gt`Owner` : gt`Member`}
              </span>
              {member.role === "member" && (isOwner || member.user_id === userId) ? (
                <Button
                  size="compact"
                  variant="ghost-muted"
                  onClick={() => void run(teamActions.removeMember(api, team.id, member.user_id))}
                >
                  {member.user_id === userId ? <T>Leave</T> : <T>Remove</T>}
                </Button>
              ) : null}
            </div>
          ))}
          {invites.map((pending) => (
            <div
              key={pending.id}
              className="flex items-center gap-3 border-b px-3 py-2.5 text-muted-foreground text-sm last:border-b-0"
            >
              <MailIcon className="mx-1 size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{pending.email}</span>
              <span className="text-xs">
                <T>Invited</T>
              </span>
              {isOwner ? (
                <Button
                  size="compact"
                  variant="ghost-muted"
                  onClick={() => void run(teamActions.withdrawInvite(api, pending.id))}
                >
                  <T>Withdraw</T>
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function SettingsTab({
  api,
  team,
  userId,
  isOwner,
  run,
}: {
  readonly api: TeamClient;
  readonly team: Team;
  readonly userId: string;
  readonly isOwner: boolean;
  readonly run: Run;
}) {
  const gt = useGT();
  return (
    <section className="overflow-hidden rounded-xl border bg-card">
      {isOwner ? (
        <div className="flex items-center gap-4 p-4">
          <div className="min-w-0 flex-1">
            <p className="font-medium text-sm">
              <T>Delete team</T>
            </p>
            <p className="text-muted-foreground text-xs">
              <T>
                Removes the team, its boards and its activity for everyone. This cannot be undone.
              </T>
            </p>
          </div>
          <Button
            size="sm"
            variant="destructive-outline"
            onClick={() => {
              if (window.confirm(gt`Delete ${{ team: team.name }} and its board for everyone?`)) {
                void run(teamActions.deleteTeam(api, team.id));
              }
            }}
          >
            <T>Delete team</T>
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-4 p-4">
          <div className="min-w-0 flex-1">
            <p className="font-medium text-sm">
              <T>Leave team</T>
            </p>
            <p className="text-muted-foreground text-xs">
              <T>You stop seeing its boards. An owner can invite you again.</T>
            </p>
          </div>
          <Button
            size="sm"
            variant="destructive-outline"
            onClick={() => void run(teamActions.removeMember(api, team.id, userId))}
          >
            <T>Leave team</T>
          </Button>
        </div>
      )}
    </section>
  );
}
