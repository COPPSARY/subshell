-- Teams and their shared boards. Clients read and write these tables directly through
-- PostgREST and Realtime with the person's own Supabase session, so row-level security is the
-- whole access model: anon gets nothing, and every row is scoped to a team the caller belongs to.

CREATE TABLE IF NOT EXISTS public.teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  created_by uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.team_members (
  team_id uuid NOT NULL REFERENCES public.teams (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'member')),
  email text,
  display_name text,
  avatar_url text,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, user_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS team_members_user_idx ON public.team_members (user_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.team_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES public.teams (id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(btrim(email)) AND email LIKE '%_@_%' AND char_length(email) <= 320),
  invited_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (team_id, email)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS team_invites_email_idx ON public.team_invites (email);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.team_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES public.teams (id) ON DELETE CASCADE,
  -- The repository's canonical key, such as github.com/owner/repo: every member's clone of it
  -- shows this board.
  repo_key text NOT NULL CHECK (char_length(repo_key) BETWEEN 1 AND 300),
  board_column text NOT NULL CHECK (board_column IN ('ideas', 'todo', 'in_progress', 'review', 'done')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 8000),
  position double precision NOT NULL,
  issue jsonb CHECK (issue IS NULL OR pg_column_size(issue) <= 2000),
  claimed_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  claimed_name text CHECK (claimed_name IS NULL OR char_length(claimed_name) <= 120),
  -- The claimer's own thread, meaningful only on their machine.
  claimed_thread text CHECK (claimed_thread IS NULL OR char_length(claimed_thread) <= 200),
  agent_status text CHECK (agent_status IS NULL OR agent_status IN ('working', 'waiting', 'failed', 'done')),
  created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS team_cards_board_idx ON public.team_cards (team_id, repo_key, board_column, position);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.is_team_member(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.team_members WHERE team_id = target AND user_id = auth.uid()
  );
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.is_team_owner(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.team_members
    WHERE team_id = target AND user_id = auth.uid() AND role = 'owner'
  );
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.create_team(team_name text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  caller uuid := auth.uid();
  claims jsonb := auth.jwt();
  created uuid;
BEGIN
  IF caller IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  IF (SELECT count(*) FROM public.team_members WHERE user_id = caller AND role = 'owner') >= 20 THEN
    RAISE EXCEPTION 'You already own 20 teams.';
  END IF;
  INSERT INTO public.teams (name, created_by) VALUES (btrim(team_name), caller) RETURNING id INTO created;
  INSERT INTO public.team_members (team_id, user_id, role, email, display_name, avatar_url)
  VALUES (
    created, caller, 'owner', lower(claims ->> 'email'),
    claims -> 'user_metadata' ->> 'full_name', claims -> 'user_metadata' ->> 'avatar_url'
  );
  RETURN created;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.accept_team_invite(invite uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  caller uuid := auth.uid();
  claims jsonb := auth.jwt();
  target uuid;
BEGIN
  IF caller IS NULL THEN RAISE EXCEPTION 'Sign in first.'; END IF;
  -- Google sign-in verifies the address; an unverified one cannot claim an invite.
  IF coalesce((claims -> 'user_metadata' ->> 'email_verified')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Your email address is not verified.';
  END IF;
  DELETE FROM public.team_invites
  WHERE id = invite AND email = lower(claims ->> 'email')
  RETURNING team_id INTO target;
  IF target IS NULL THEN RAISE EXCEPTION 'This invite is not for you, or it was withdrawn.'; END IF;
  INSERT INTO public.team_members (team_id, user_id, role, email, display_name, avatar_url)
  VALUES (
    target, caller, 'member', lower(claims ->> 'email'),
    claims -> 'user_metadata' ->> 'full_name', claims -> 'user_metadata' ->> 'avatar_url'
  )
  ON CONFLICT (team_id, user_id) DO NOTHING;
  RETURN target;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.team_cards_touch() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.updated_at := now();
  -- A card stays on the board it was made on, and keeps its author.
  NEW.team_id := OLD.team_id;
  NEW.repo_key := OLD.repo_key;
  NEW.created_by := OLD.created_by;
  IF NEW.claimed_by IS DISTINCT FROM OLD.claimed_by AND NEW.claimed_by IS NOT NULL THEN
    IF NEW.claimed_by <> auth.uid() THEN
      RAISE EXCEPTION 'You can only claim a card for yourself.';
    END IF;
    NEW.claimed_name := coalesce(
      auth.jwt() -> 'user_metadata' ->> 'full_name', auth.jwt() ->> 'email'
    );
  ELSIF NEW.claimed_by IS NULL THEN
    NEW.claimed_name := NULL;
    NEW.claimed_thread := NULL;
    NEW.agent_status := NULL;
  ELSE
    NEW.claimed_name := OLD.claimed_name;
    IF (NEW.claimed_thread IS DISTINCT FROM OLD.claimed_thread
        OR NEW.agent_status IS DISTINCT FROM OLD.agent_status)
       AND NEW.claimed_by <> auth.uid() THEN
      RAISE EXCEPTION 'Only the person working on a card reports its agent.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS team_cards_touch ON public.team_cards;
--> statement-breakpoint
CREATE TRIGGER team_cards_touch BEFORE UPDATE ON public.team_cards
FOR EACH ROW EXECUTE FUNCTION public.team_cards_touch();
--> statement-breakpoint
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.team_invites ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.team_cards ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.teams, public.team_members, public.team_invites, public.team_cards FROM anon, authenticated;
--> statement-breakpoint
GRANT SELECT, UPDATE (name), DELETE ON public.teams TO authenticated;
--> statement-breakpoint
GRANT SELECT, DELETE ON public.team_members TO authenticated;
--> statement-breakpoint
GRANT SELECT, INSERT (team_id, email), DELETE ON public.team_invites TO authenticated;
--> statement-breakpoint
GRANT SELECT, DELETE ON public.team_cards TO authenticated;
--> statement-breakpoint
GRANT INSERT (team_id, repo_key, board_column, title, body, position, issue) ON public.team_cards TO authenticated;
--> statement-breakpoint
GRANT UPDATE (board_column, title, body, position, issue, claimed_by, claimed_thread, agent_status) ON public.team_cards TO authenticated;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.is_team_member(uuid), public.is_team_owner(uuid), public.create_team(text), public.accept_team_invite(uuid) FROM PUBLIC, anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.is_team_member(uuid), public.is_team_owner(uuid), public.create_team(text), public.accept_team_invite(uuid) TO authenticated;
--> statement-breakpoint
DROP POLICY IF EXISTS teams_read ON public.teams;
--> statement-breakpoint
CREATE POLICY teams_read ON public.teams FOR SELECT TO authenticated USING (public.is_team_member(id));
--> statement-breakpoint
DROP POLICY IF EXISTS teams_rename ON public.teams;
--> statement-breakpoint
CREATE POLICY teams_rename ON public.teams FOR UPDATE TO authenticated
USING (public.is_team_owner(id)) WITH CHECK (public.is_team_owner(id));
--> statement-breakpoint
DROP POLICY IF EXISTS teams_delete ON public.teams;
--> statement-breakpoint
CREATE POLICY teams_delete ON public.teams FOR DELETE TO authenticated USING (public.is_team_owner(id));
--> statement-breakpoint
DROP POLICY IF EXISTS members_read ON public.team_members;
--> statement-breakpoint
CREATE POLICY members_read ON public.team_members FOR SELECT TO authenticated USING (public.is_team_member(team_id));
--> statement-breakpoint
DROP POLICY IF EXISTS members_leave_or_remove ON public.team_members;
--> statement-breakpoint
-- A member may leave and an owner may remove members; an owner deletes the team instead.
CREATE POLICY members_leave_or_remove ON public.team_members FOR DELETE TO authenticated
USING (role = 'member' AND (user_id = auth.uid() OR public.is_team_owner(team_id)));
--> statement-breakpoint
DROP POLICY IF EXISTS invites_read ON public.team_invites;
--> statement-breakpoint
CREATE POLICY invites_read ON public.team_invites FOR SELECT TO authenticated
USING (public.is_team_member(team_id) OR email = lower(auth.jwt() ->> 'email'));
--> statement-breakpoint
DROP POLICY IF EXISTS invites_create ON public.team_invites;
--> statement-breakpoint
CREATE POLICY invites_create ON public.team_invites FOR INSERT TO authenticated
WITH CHECK (public.is_team_owner(team_id));
--> statement-breakpoint
DROP POLICY IF EXISTS invites_withdraw_or_decline ON public.team_invites;
--> statement-breakpoint
CREATE POLICY invites_withdraw_or_decline ON public.team_invites FOR DELETE TO authenticated
USING (public.is_team_owner(team_id) OR email = lower(auth.jwt() ->> 'email'));
--> statement-breakpoint
DROP POLICY IF EXISTS cards_read ON public.team_cards;
--> statement-breakpoint
CREATE POLICY cards_read ON public.team_cards FOR SELECT TO authenticated USING (public.is_team_member(team_id));
--> statement-breakpoint
DROP POLICY IF EXISTS cards_create ON public.team_cards;
--> statement-breakpoint
CREATE POLICY cards_create ON public.team_cards FOR INSERT TO authenticated
WITH CHECK (public.is_team_member(team_id) AND created_by = auth.uid());
--> statement-breakpoint
DROP POLICY IF EXISTS cards_update ON public.team_cards;
--> statement-breakpoint
-- Who may claim, and who may report the agent, is enforced by the team_cards_touch trigger.
CREATE POLICY cards_update ON public.team_cards FOR UPDATE TO authenticated
USING (public.is_team_member(team_id)) WITH CHECK (public.is_team_member(team_id));
--> statement-breakpoint
DROP POLICY IF EXISTS cards_delete ON public.team_cards;
--> statement-breakpoint
CREATE POLICY cards_delete ON public.team_cards FOR DELETE TO authenticated USING (public.is_team_member(team_id));
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.team_cards, public.team_members, public.team_invites;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;
