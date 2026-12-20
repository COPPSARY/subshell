import type { BoardColumn } from "@t3tools/contracts";
import {
  REALTIME_SUBSCRIBE_STATES,
  type RealtimeChannel,
  type RealtimePostgresChangesPayload,
} from "@supabase/realtime-js";
import { useSyncExternalStore } from "react";

import { useCloudAuth } from "~/cloud/CloudAuthProvider";
import { resolveCloudPublicConfig } from "~/cloud/publicConfig";

import {
  createTeamClient,
  type Team,
  type TeamActivity,
  type TeamCard,
  type TeamClient,
  type TeamInvite,
  type TeamMember,
  unwrap,
} from "./teamClient";

interface LiveStore<S> {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => S;
  readonly update: (change: (state: S) => S) => void;
  readonly refresh: () => void;
}

/** Holds one Realtime channel open while anything reads the store, and none otherwise. */
function createLiveStore<S>(
  initial: S,
  start: (store: Pick<LiveStore<S>, "update">) => { stop: () => void; refresh: () => void },
): LiveStore<S> {
  let state = initial;
  let running: { stop: () => void; refresh: () => void } | null = null;
  const listeners = new Set<() => void>();
  const update = (change: (state: S) => S) => {
    state = change(state);
    for (const listener of listeners) listener();
  };
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      running ??= start({ update });
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          running?.stop();
          running = null;
        }
      };
    },
    getSnapshot: () => state,
    update,
    refresh: () => running?.refresh(),
  };
}

const teamClients = new Map<string, TeamClient>();

function teamClientFor(
  url: string,
  publishableKey: string,
  getToken: () => Promise<string | null>,
) {
  const key = `${url}\u0000${publishableKey}`;
  let api = teamClients.get(key);
  if (!api) {
    api = createTeamClient({ url, publishableKey, getToken });
    teamClients.set(key, api);
  }
  return api;
}

/** The team client for the signed-in person, or null without SubShell Connect sign-in. */
export function useTeamSession(): { readonly api: TeamClient; readonly userId: string } | null {
  const auth = useCloudAuth();
  const { supabaseUrl, supabasePublishableKey } = resolveCloudPublicConfig();
  if (!auth.isSignedIn || !auth.userId || !supabaseUrl || !supabasePublishableKey) return null;
  return {
    api: teamClientFor(supabaseUrl, supabasePublishableKey, auth.getToken),
    userId: auth.userId,
  };
}

export interface TeamsState {
  readonly status: "loading" | "ready" | "error";
  readonly error: string | null;
  readonly teams: ReadonlyArray<Team>;
  readonly members: ReadonlyArray<TeamMember>;
  readonly invites: ReadonlyArray<TeamInvite>;
}

const EMPTY_TEAMS: TeamsState = {
  status: "loading",
  error: null,
  teams: [],
  members: [],
  invites: [],
};

const teamsStores = new Map<string, LiveStore<TeamsState>>();

function teamsStoreFor(client: TeamClient, userId: string) {
  let store = teamsStores.get(userId);
  if (store) return store;
  store = createLiveStore(EMPTY_TEAMS, ({ update }) => {
    let stopped = false;
    const load = async () => {
      try {
        const [teams, members, invites] = await Promise.all([
          client.rest.from("teams").select("id, name").order("created_at"),
          client.rest
            .from("team_members")
            .select("team_id, user_id, role, email, display_name, avatar_url")
            .order("joined_at"),
          client.rest.from("team_invites").select("id, team_id, email, created_at"),
        ]);
        if (stopped) return;
        update(() => ({
          status: "ready",
          error: null,
          teams: unwrap(teams) as Team[],
          members: unwrap(members) as TeamMember[],
          invites: unwrap(invites) as TeamInvite[],
        }));
      } catch (error) {
        if (!stopped) update((state) => ({ ...state, status: "error", error: String(error) }));
      }
    };
    // Membership and invite rows change rarely and the lists are small, so any change rereads.
    const channel = client.realtime
      .channel(`subshell-teams:${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "team_members" }, () => {
        void load();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "team_invites" }, () => {
        void load();
      });
    void load();
    joinLive(client, channel, () => void load());
    return {
      stop: () => {
        stopped = true;
        void client.realtime.removeChannel(channel);
      },
      refresh: () => void load(),
    };
  });
  teamsStores.set(userId, store);
  return store;
}

/**
 * Joins once the session token is on the socket: a channel that joins first is anonymous and
 * Supabase rejects its filters. Reads on join, so no change between the read and the join is lost.
 */
function joinLive(api: TeamClient, channel: RealtimeChannel, onLive: () => void) {
  void api.realtime.setAuth().then(() =>
    channel.subscribe((status) => {
      if (status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) onLive();
    }),
  );
}

const noopSubscribe = () => () => {};
const emptyTeams = () => EMPTY_TEAMS;

export function useTeams(session: ReturnType<typeof useTeamSession>): TeamsState & {
  readonly refresh: () => void;
} {
  const store = session ? teamsStoreFor(session.api, session.userId) : null;
  const state = useSyncExternalStore(
    store?.subscribe ?? noopSubscribe,
    store?.getSnapshot ?? emptyTeams,
  );
  return { ...state, refresh: () => store?.refresh() };
}

export interface TeamBoardState {
  readonly status: "loading" | "ready" | "error";
  readonly error: string | null;
  readonly cards: ReadonlyArray<TeamCard>;
}

const EMPTY_BOARD: TeamBoardState = { status: "loading", error: null, cards: [] };
const boardStores = new Map<string, LiveStore<TeamBoardState>>();

function upsertCard(cards: ReadonlyArray<TeamCard>, card: TeamCard): ReadonlyArray<TeamCard> {
  const rest = cards.filter((candidate) => candidate.id !== card.id);
  return [...rest, card].toSorted((a, b) => a.position - b.position);
}

function boardStoreFor(client: TeamClient, teamId: string, repoKey: string) {
  const key = `${teamId}\u0000${repoKey}`;
  let store = boardStores.get(key);
  if (store) return store;
  store = createLiveStore(EMPTY_BOARD, ({ update }) => {
    let stopped = false;
    const load = async () => {
      try {
        const cards = unwrap(
          await client.rest
            .from("team_cards")
            .select("*")
            .eq("team_id", teamId)
            .eq("repo_key", repoKey)
            .order("position"),
        ) as TeamCard[];
        if (!stopped) update(() => ({ status: "ready", error: null, cards }));
      } catch (error) {
        if (!stopped) update((state) => ({ ...state, status: "error", error: String(error) }));
      }
    };
    const apply = (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
      if (payload.eventType === "DELETE") {
        const id = payload.old.id;
        update((state) => ({ ...state, cards: state.cards.filter((card) => card.id !== id) }));
        return;
      }
      const card = payload.new as unknown as TeamCard;
      update((state) => ({
        ...state,
        cards:
          card.repo_key === repoKey
            ? upsertCard(state.cards, card)
            : state.cards.filter((candidate) => candidate.id !== card.id),
      }));
    };
    const channel = client.realtime
      .channel(`subshell-board:${teamId}:${repoKey}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "team_cards", filter: `team_id=eq.${teamId}` },
        apply,
      );
    void load();
    joinLive(client, channel, () => void load());
    return {
      stop: () => {
        stopped = true;
        void client.realtime.removeChannel(channel);
      },
      refresh: () => void load(),
    };
  });
  boardStores.set(key, store);
  return store;
}

const emptyBoard = () => EMPTY_BOARD;

export function useTeamBoard(
  client: TeamClient | null,
  teamId: string | null,
  repoKey: string | null,
): TeamBoardState & { readonly apply: (card: TeamCard) => void } {
  const store = client && teamId && repoKey ? boardStoreFor(client, teamId, repoKey) : null;
  const state = useSyncExternalStore(
    store?.subscribe ?? noopSubscribe,
    store?.getSnapshot ?? emptyBoard,
  );
  return {
    ...state,
    // A write's own result shows at once; the Realtime echo of it then changes nothing.
    apply: (card) =>
      store?.update((current) => ({ ...current, cards: upsertCard(current.cards, card) })),
  };
}

export const teamActions = {
  createTeam: async (client: TeamClient, name: string) =>
    unwrap(await client.rest.rpc("create_team", { team_name: name })) as string,
  invite: async (client: TeamClient, teamId: string, email: string) => {
    unwrap(
      await client.rest
        .from("team_invites")
        .insert({ team_id: teamId, email: email.trim().toLowerCase() }),
    );
  },
  withdrawInvite: async (client: TeamClient, inviteId: string) => {
    unwrap(await client.rest.from("team_invites").delete().eq("id", inviteId));
  },
  acceptInvite: async (client: TeamClient, inviteId: string) =>
    unwrap(await client.rest.rpc("accept_team_invite", { invite: inviteId })) as string,
  removeMember: async (client: TeamClient, teamId: string, userId: string) => {
    unwrap(
      await client.rest.from("team_members").delete().eq("team_id", teamId).eq("user_id", userId),
    );
  },
  deleteTeam: async (client: TeamClient, teamId: string) => {
    unwrap(await client.rest.from("teams").delete().eq("id", teamId));
  },
  createCard: async (
    client: TeamClient,
    card: {
      readonly teamId: string;
      readonly repoKey: string;
      readonly column: BoardColumn;
      readonly title: string;
      readonly position: number;
    },
  ) =>
    unwrap(
      await client.rest
        .from("team_cards")
        .insert({
          team_id: card.teamId,
          repo_key: card.repoKey,
          board_column: card.column,
          title: card.title,
          position: card.position,
        })
        .select("*")
        .single(),
    ) as TeamCard,
  updateCard: async (
    client: TeamClient,
    id: string,
    patch: Partial<
      Pick<
        TeamCard,
        | "board_column"
        | "title"
        | "body"
        | "position"
        | "claimed_by"
        | "claimed_thread"
        | "agent_status"
      >
    >,
  ) =>
    unwrap(
      await client.rest.from("team_cards").update(patch).eq("id", id).select("*").single(),
    ) as TeamCard,
  deleteCard: async (client: TeamClient, id: string) => {
    unwrap(await client.rest.from("team_cards").delete().eq("id", id));
  },
};

const EMPTY_CLAIMS: ReadonlyArray<TeamCard> = [];
const claimStores = new Map<string, LiveStore<ReadonlyArray<TeamCard>>>();

function claimStoreFor(api: TeamClient, userId: string) {
  let store = claimStores.get(userId);
  if (store) return store;
  store = createLiveStore(EMPTY_CLAIMS, ({ update }) => {
    let stopped = false;
    const load = async () => {
      const result = await api.rest
        .from("team_cards")
        .select("*")
        .eq("claimed_by", userId)
        .not("claimed_thread", "is", null)
        .limit(100);
      if (!stopped && !result.error) update(() => result.data as TeamCard[]);
    };
    const channel = api.realtime
      .channel(`subshell-claims:${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "team_cards" }, (payload) => {
        const changed = payload.eventType === "DELETE" ? null : (payload.new as TeamCard);
        const id = payload.eventType === "DELETE" ? payload.old.id : changed?.id;
        update((cards) => {
          const rest = cards.filter((card) => card.id !== id);
          return changed && changed.claimed_by === userId && changed.claimed_thread
            ? [...rest, changed]
            : rest;
        });
      });
    void load();
    joinLive(api, channel, () => void load());
    return {
      stop: () => {
        stopped = true;
        void api.realtime.removeChannel(channel);
      },
      refresh: () => void load(),
    };
  });
  claimStores.set(userId, store);
  return store;
}

const emptyClaims = () => EMPTY_CLAIMS;

/** Team cards I took that point at a thread, kept live while signed in. */
export function useMyClaimedCards(session: ReturnType<typeof useTeamSession>) {
  const store = session ? claimStoreFor(session.api, session.userId) : null;
  return useSyncExternalStore(store?.subscribe ?? noopSubscribe, store?.getSnapshot ?? emptyClaims);
}

const FEED_LENGTH = 60;

export interface TeamActivityState {
  readonly status: "loading" | "ready" | "error";
  readonly events: ReadonlyArray<TeamActivity>;
}

const EMPTY_ACTIVITY: TeamActivityState = { status: "loading", events: [] };
const activityStores = new Map<string, LiveStore<TeamActivityState>>();

function activityStoreFor(api: TeamClient, teamId: string) {
  let store = activityStores.get(teamId);
  if (store) return store;
  store = createLiveStore(EMPTY_ACTIVITY, ({ update }) => {
    let stopped = false;
    const load = async () => {
      const result = await api.rest
        .from("team_activity")
        .select("*")
        .eq("team_id", teamId)
        .order("created_at", { ascending: false })
        .limit(FEED_LENGTH);
      if (stopped) return;
      update((state) =>
        result.error
          ? { ...state, status: "error" }
          : { status: "ready", events: result.data as TeamActivity[] },
      );
    };
    // The database only ever appends to the feed, so new rows are all there is to follow.
    const channel = api.realtime.channel(`subshell-activity:${teamId}`).on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "team_activity",
        filter: `team_id=eq.${teamId}`,
      },
      (payload) => {
        const event = payload.new as TeamActivity;
        update((state) => ({
          ...state,
          events: [event, ...state.events.filter((known) => known.id !== event.id)].slice(
            0,
            FEED_LENGTH,
          ),
        }));
      },
    );
    void load();
    joinLive(api, channel, () => void load());
    return {
      stop: () => {
        stopped = true;
        void api.realtime.removeChannel(channel);
      },
      refresh: () => void load(),
    };
  });
  activityStores.set(teamId, store);
  return store;
}

const emptyActivity = () => EMPTY_ACTIVITY;

/** A team's recent activity, newest first, kept live while anything shows it. */
export function useTeamActivity(api: TeamClient | null, teamId: string | null) {
  const store = api && teamId ? activityStoreFor(api, teamId) : null;
  return useSyncExternalStore(
    store?.subscribe ?? noopSubscribe,
    store?.getSnapshot ?? emptyActivity,
  );
}

const teamCardStores = new Map<string, LiveStore<TeamBoardState>>();

/** Every board of a team at once, for the Teams overview. */
function teamCardStoreFor(api: TeamClient, teamId: string) {
  let store = teamCardStores.get(teamId);
  if (store) return store;
  store = createLiveStore(EMPTY_BOARD, ({ update }) => {
    let stopped = false;
    const load = async () => {
      try {
        const cards = unwrap(
          await api.rest
            .from("team_cards")
            .select("*")
            .eq("team_id", teamId)
            .order("position")
            .limit(2000),
        ) as TeamCard[];
        if (!stopped) update(() => ({ status: "ready", error: null, cards }));
      } catch (error) {
        if (!stopped) update((state) => ({ ...state, status: "error", error: String(error) }));
      }
    };
    const channel = api.realtime
      .channel(`subshell-team-cards:${teamId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "team_cards", filter: `team_id=eq.${teamId}` },
        (payload) => {
          if (payload.eventType === "DELETE") {
            const id = payload.old.id;
            update((state) => ({ ...state, cards: state.cards.filter((card) => card.id !== id) }));
            return;
          }
          const card = payload.new as unknown as TeamCard;
          update((state) => ({ ...state, cards: upsertCard(state.cards, card) }));
        },
      );
    void load();
    joinLive(api, channel, () => void load());
    return {
      stop: () => {
        stopped = true;
        void api.realtime.removeChannel(channel);
      },
      refresh: () => void load(),
    };
  });
  teamCardStores.set(teamId, store);
  return store;
}

export function useTeamCards(api: TeamClient | null, teamId: string | null) {
  const store = api && teamId ? teamCardStoreFor(api, teamId) : null;
  return useSyncExternalStore(store?.subscribe ?? noopSubscribe, store?.getSnapshot ?? emptyBoard);
}
