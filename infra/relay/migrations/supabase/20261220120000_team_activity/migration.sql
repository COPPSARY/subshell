-- What happened on a team, for the feed on the team board and the Teams page. Rows are written
-- only by the triggers below, so a client can read its teams' activity but never forge it.
CREATE TABLE IF NOT EXISTS public.team_activity (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  team_id uuid NOT NULL REFERENCES public.teams (id) ON DELETE CASCADE,
  -- The board the event happened on; NULL for team events such as someone joining.
  repo_key text,
  actor uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  actor_name text,
  kind text NOT NULL CHECK (kind IN (
    'card_added', 'card_moved', 'card_claimed', 'card_released', 'card_deleted',
    'agent_working', 'agent_waiting', 'agent_failed', 'agent_done',
    'member_joined', 'member_left'
  )),
  -- Kept without a foreign key so the feed still names a card after it is deleted.
  card_id uuid,
  card_title text,
  board_column text,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS team_activity_team_idx ON public.team_activity (team_id, created_at DESC);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.team_activity_add(
  target_team uuid, target_repo text, who uuid, who_name text, what text,
  card uuid, title text, target_column text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.team_activity (team_id, repo_key, actor, actor_name, kind, card_id, card_title, board_column)
  VALUES (target_team, target_repo, who, who_name, what, card, title, target_column);
  -- The feed shows recent work; a month of it is plenty.
  DELETE FROM public.team_activity
  WHERE team_id = target_team AND created_at < now() - interval '30 days';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.team_cards_activity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  who uuid := auth.uid();
  who_name text := coalesce(auth.jwt() -> 'user_metadata' ->> 'full_name', auth.jwt() ->> 'email');
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.team_activity_add(NEW.team_id, NEW.repo_key, who, who_name, 'card_added', NEW.id, NEW.title, NEW.board_column);
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    -- Deleting a team deletes its cards too, and its feed with them.
    IF EXISTS (SELECT 1 FROM public.teams WHERE id = OLD.team_id) THEN
      PERFORM public.team_activity_add(OLD.team_id, OLD.repo_key, who, who_name, 'card_deleted', OLD.id, OLD.title, OLD.board_column);
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.board_column IS DISTINCT FROM OLD.board_column THEN
    PERFORM public.team_activity_add(NEW.team_id, NEW.repo_key, who, who_name, 'card_moved', NEW.id, NEW.title, NEW.board_column);
  END IF;
  IF NEW.claimed_by IS DISTINCT FROM OLD.claimed_by THEN
    PERFORM public.team_activity_add(
      NEW.team_id, NEW.repo_key, who, who_name,
      CASE WHEN NEW.claimed_by IS NULL THEN 'card_released' ELSE 'card_claimed' END,
      NEW.id, NEW.title, NEW.board_column
    );
  END IF;
  -- The claimer's machine reports its agent, so the agent's events belong to the claimer.
  IF NEW.agent_status IS DISTINCT FROM OLD.agent_status AND NEW.agent_status IS NOT NULL THEN
    PERFORM public.team_activity_add(
      NEW.team_id, NEW.repo_key, NEW.claimed_by, NEW.claimed_name, 'agent_' || NEW.agent_status,
      NEW.id, NEW.title, NEW.board_column
    );
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS team_cards_activity ON public.team_cards;
--> statement-breakpoint
CREATE TRIGGER team_cards_activity AFTER INSERT OR UPDATE OR DELETE ON public.team_cards
FOR EACH ROW EXECUTE FUNCTION public.team_cards_activity();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.team_members_activity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.team_activity_add(NEW.team_id, NULL, NEW.user_id, coalesce(NEW.display_name, NEW.email), 'member_joined', NULL, NULL, NULL);
    RETURN NEW;
  END IF;
  -- A deleted team takes its members with it; there is no feed left to write to.
  IF EXISTS (SELECT 1 FROM public.teams WHERE id = OLD.team_id) THEN
    PERFORM public.team_activity_add(OLD.team_id, NULL, OLD.user_id, coalesce(OLD.display_name, OLD.email), 'member_left', NULL, NULL, NULL);
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS team_members_activity ON public.team_members;
--> statement-breakpoint
CREATE TRIGGER team_members_activity AFTER INSERT OR DELETE ON public.team_members
FOR EACH ROW EXECUTE FUNCTION public.team_members_activity();
--> statement-breakpoint
ALTER TABLE public.team_activity ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.team_activity FROM anon, authenticated;
--> statement-breakpoint
GRANT SELECT ON public.team_activity TO authenticated;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.team_activity_add(uuid, text, uuid, text, text, uuid, text, text), public.team_cards_activity(), public.team_members_activity() FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
DROP POLICY IF EXISTS activity_read ON public.team_activity;
--> statement-breakpoint
CREATE POLICY activity_read ON public.team_activity FOR SELECT TO authenticated USING (public.is_team_member(team_id));
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.team_activity;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;
