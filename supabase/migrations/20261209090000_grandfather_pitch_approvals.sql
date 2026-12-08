-- INSIGNAR: turning "review each page before it goes live" ON must not hide pages
-- that are already live. Called when the rep switches the setting on: every
-- finished (completed or failed-to-template), still-active session without an
-- approval is approved at its current details_revision, exactly as if the rep had
-- approved it. Pitches produced afterwards bump details_revision and wait for the
-- rep as usual (heldForReview in lib/domain/render-state.ts).
create function public.grandfather_pitch_approvals(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_count integer;
begin
  update public.sessions s
     set pitch_approved_at       = now(),
         pitch_approved_revision = s.details_revision
   where s.user_id = p_user_id
     and s.status = 'active'
     and s.enrichment_status in ('completed', 'failed')
     and s.pitch_approved_revision is null;
  get diagnostics v_count = row_count;
  return v_count;
end $fn$;

revoke all on function public.grandfather_pitch_approvals(uuid) from public, anon, authenticated;
grant execute on function public.grandfather_pitch_approvals(uuid) to service_role;
