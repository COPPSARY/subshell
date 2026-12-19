import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { UsersIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { AppRouteModal, AppRouteModalClose } from "~/components/AppRouteModal";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { ScrollArea } from "~/components/ui/scroll-area";
import { useCloudAuth } from "~/cloud/CloudAuthProvider";
import type { Team, TeamClient, TeamInvite, TeamMember } from "~/team/teamClient";
import { teamActions, useTeamSession, useTeams } from "~/team/teamState";

export function TeamPage() {
  const gt = useGT();
  const auth = useCloudAuth();
  const session = useTeamSession();
  const teams = useTeams(session);
  const [error, setError] = useState<string | null>(null);
  const myEmail = auth.user?.email?.toLowerCase() ?? null;

  const run = async (work: Promise<unknown>) => {
    try {
      await work;
      setError(null);
      teams.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const createTeam = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session) return;
    const input = event.currentTarget.elements.namedItem("name") as HTMLInputElement;
    const name = input.value.trim();
    if (name === "") return;
    input.value = "";
    void run(teamActions.createTeam(session.api, name.slice(0, 80)));
  };

  const myInvites = teams.invites.filter((invite) => invite.email === myEmail);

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
        <ScrollArea className="min-h-0 flex-1">
          <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-6">
            {!session ? (
              <SignedOut signIn={() => void auth.signIn({ returnTo: "/team" })} />
            ) : (
              <>
                <p className="text-muted-foreground text-sm">
                  <T>
                    A team shares one board per repository. Everyone works in their own copy of the
                    repo and sends cards to their own agents; teammates see who took a card and how
                    their agent is doing. Code and chats never leave your machine.
                  </T>
                </p>
                {error ? (
                  <p role="alert" className="text-destructive-foreground text-sm">
                    {error}
                  </p>
                ) : null}
                {teams.status === "error" ? (
                  <p role="alert" className="text-destructive-foreground text-sm">
                    {gt`Could not load your teams: ${{ reason: teams.error ?? "" }}`}
                  </p>
                ) : null}
                {myInvites.length > 0 ? (
                  <section className="flex flex-col gap-2">
                    <h2 className="font-medium text-sm">
                      <T>Invitations</T>
                    </h2>
                    {myInvites.map((invite) => (
                      <InvitationRow
                        key={invite.id}
                        invite={invite}
                        teamName={teams.teams.find((team) => team.id === invite.team_id)?.name}
                        onAccept={() => void run(teamActions.acceptInvite(session.api, invite.id))}
                        onDecline={() =>
                          void run(teamActions.withdrawInvite(session.api, invite.id))
                        }
                      />
                    ))}
                  </section>
                ) : null}
                {teams.status === "loading" ? (
                  <p className="text-muted-foreground text-sm">
                    <T>Loading teams…</T>
                  </p>
                ) : (
                  teams.teams
                    .filter((team) =>
                      teams.members.some(
                        (member) => member.team_id === team.id && member.user_id === session.userId,
                      ),
                    )
                    .map((team) => (
                      <TeamSection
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
                    ))
                )}
                <form onSubmit={createTeam} className="flex items-center gap-2">
                  <Input
                    name="name"
                    size="sm"
                    maxLength={80}
                    placeholder={gt`New team name`}
                    aria-label={gt`New team name`}
                  />
                  <Button type="submit" size="sm">
                    <T>Create team</T>
                  </Button>
                </form>
              </>
            )}
          </div>
        </ScrollArea>
      </div>
    </AppRouteModal>
  );
}

function SignedOut({ signIn }: { readonly signIn: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-muted-foreground text-sm">
        <T>Sign in to SubShell Connect to create a team or accept an invitation.</T>
      </p>
      <Button size="sm" onClick={signIn}>
        <T>Sign in</T>
      </Button>
    </div>
  );
}

function InvitationRow({
  invite,
  teamName,
  onAccept,
  onDecline,
}: {
  readonly invite: TeamInvite;
  readonly teamName: string | undefined;
  readonly onAccept: () => void;
  readonly onDecline: () => void;
}) {
  const gt = useGT();
  return (
    <div className="flex items-center gap-2 rounded-lg border p-3 text-sm">
      <span className="min-w-0 flex-1 truncate">
        {gt`You're invited to ${{ team: teamName ?? invite.team_id }}`}
      </span>
      <Button size="compact" variant="ghost" onClick={onDecline}>
        <T>Decline</T>
      </Button>
      <Button size="compact" onClick={onAccept}>
        <T>Join</T>
      </Button>
    </div>
  );
}

function TeamSection({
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
  readonly run: (work: Promise<unknown>) => Promise<void>;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const isOwner = members.some((member) => member.user_id === userId && member.role === "owner");

  const invite = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem("email") as HTMLInputElement;
    const email = input.value.trim();
    if (email === "") return;
    input.value = "";
    void run(teamActions.invite(api, team.id, email));
  };

  return (
    <section className="flex flex-col gap-3 rounded-xl border p-4">
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate font-medium text-sm">{team.name}</h2>
        <Button
          size="compact"
          variant="outline"
          onClick={() => void navigate({ to: "/board", search: { team: team.id } })}
        >
          <T>Open board</T>
        </Button>
      </div>
      <ul className="flex flex-col gap-1.5">
        {members.map((member) => (
          <li key={member.user_id} className="flex items-center gap-2 text-sm">
            <MemberAvatar member={member} />
            <span className="min-w-0 flex-1 truncate">
              {member.display_name ?? member.email ?? member.user_id}
              {member.user_id === userId ? ` ${gt`(you)`}` : ""}
            </span>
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
          </li>
        ))}
      </ul>
      {isOwner ? (
        <>
          {invites.length > 0 ? (
            <ul className="flex flex-col gap-1.5">
              {invites.map((pending) => (
                <li
                  key={pending.id}
                  className="flex items-center gap-2 text-muted-foreground text-sm"
                >
                  <span className="min-w-0 flex-1 truncate">
                    {gt`${{ email: pending.email }} (invited)`}
                  </span>
                  <Button
                    size="compact"
                    variant="ghost-muted"
                    onClick={() => void run(teamActions.withdrawInvite(api, pending.id))}
                  >
                    <T>Withdraw</T>
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <form onSubmit={invite} className="flex items-center gap-2">
            <Input
              name="email"
              type="email"
              size="sm"
              placeholder={gt`teammate@example.com`}
              aria-label={gt`Invite by email`}
            />
            <Button type="submit" size="sm" variant="outline">
              <T>Invite</T>
            </Button>
          </form>
          <p className="text-muted-foreground text-xs">
            <T>
              They join by signing in to SubShell Connect with that Google address and opening
              Teams.
            </T>
          </p>
          <div>
            <Button
              size="compact"
              variant="ghost-muted"
              onClick={() => {
                if (window.confirm(gt`Delete ${{ team: team.name }} and its board for everyone?`)) {
                  void run(teamActions.deleteTeam(api, team.id));
                }
              }}
            >
              <T>Delete team</T>
            </Button>
          </div>
        </>
      ) : null}
    </section>
  );
}

function MemberAvatar({ member }: { readonly member: TeamMember }) {
  const label = member.display_name ?? member.email ?? "?";
  return member.avatar_url ? (
    <img
      src={member.avatar_url}
      alt=""
      referrerPolicy="no-referrer"
      className="size-6 shrink-0 rounded-full"
    />
  ) : (
    <span
      aria-hidden
      className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted font-medium text-xs"
    >
      {label.slice(0, 1).toUpperCase()}
    </span>
  );
}
