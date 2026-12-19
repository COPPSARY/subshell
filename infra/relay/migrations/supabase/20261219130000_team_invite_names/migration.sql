-- Someone invited to a team may read that team's name, so the invite can say who it is from.
DROP POLICY IF EXISTS teams_read_invited ON public.teams;
--> statement-breakpoint
CREATE POLICY teams_read_invited ON public.teams FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM public.team_invites invite
  WHERE invite.team_id = teams.id AND invite.email = lower(auth.jwt() ->> 'email')
));
