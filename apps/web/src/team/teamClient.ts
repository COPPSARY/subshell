import type { BoardColumn } from "@t3tools/contracts";
import { PostgrestClient } from "@supabase/postgrest-js";
import { RealtimeClient } from "@supabase/realtime-js";

// Teams live in SubShell Connect's Supabase project. The app reads and writes them with the
// person's own session; row-level security there decides what each person may see and change.

export interface Team {
  readonly id: string;
  readonly name: string;
}

export interface TeamMember {
  readonly team_id: string;
  readonly user_id: string;
  readonly role: "owner" | "member";
  readonly email: string | null;
  readonly display_name: string | null;
  readonly avatar_url: string | null;
}

export interface TeamInvite {
  readonly id: string;
  readonly team_id: string;
  readonly email: string;
  readonly created_at: string;
}

export type TeamAgentStatus = "working" | "waiting" | "failed" | "done";

export interface TeamCard {
  readonly id: string;
  readonly team_id: string;
  readonly repo_key: string;
  readonly board_column: BoardColumn;
  readonly title: string;
  readonly body: string;
  readonly position: number;
  readonly issue: {
    readonly displayKey: string;
    readonly url: string;
    readonly state: "open" | "closed";
  } | null;
  readonly claimed_by: string | null;
  readonly claimed_name: string | null;
  /** `environmentId/threadId` on the claimer's machine. */
  readonly claimed_thread: string | null;
  readonly agent_status: TeamAgentStatus | null;
  readonly created_by: string;
  readonly updated_at: string;
}

export type TeamActivityKind =
  | "card_added"
  | "card_moved"
  | "card_claimed"
  | "card_released"
  | "card_deleted"
  | "agent_working"
  | "agent_waiting"
  | "agent_failed"
  | "agent_done"
  | "member_joined"
  | "member_left";

/** One line of a team's feed, written by the database when cards or members change. */
export interface TeamActivity {
  readonly id: number;
  readonly team_id: string;
  readonly repo_key: string | null;
  readonly actor: string | null;
  readonly actor_name: string | null;
  readonly kind: TeamActivityKind;
  readonly card_id: string | null;
  readonly card_title: string | null;
  readonly board_column: BoardColumn | null;
  readonly created_at: string;
}

export interface TeamClient {
  readonly rest: PostgrestClient;
  readonly realtime: RealtimeClient;
}

export function createTeamClient(input: {
  readonly url: string;
  readonly publishableKey: string;
  readonly getToken: () => Promise<string | null>;
}): TeamClient {
  const base = input.url.replace(/\/+$/u, "");
  const rest = new PostgrestClient(`${base}/rest/v1`, {
    headers: { apikey: input.publishableKey },
    fetch: async (request, init) => {
      const token = await input.getToken();
      const headers = new Headers(init?.headers);
      if (token) headers.set("Authorization", `Bearer ${token}`);
      return fetch(request, { ...init, headers });
    },
  });
  const realtime = new RealtimeClient(`${base.replace(/^http/u, "ws")}/realtime/v1`, {
    params: { apikey: input.publishableKey },
    accessToken: input.getToken,
  });
  return { rest, realtime };
}

export function unwrap<T>(result: {
  readonly data: T | null;
  readonly error: { readonly message: string } | null;
}): T {
  // The database explains refusals (row-level security, limits) in its own message.
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}
