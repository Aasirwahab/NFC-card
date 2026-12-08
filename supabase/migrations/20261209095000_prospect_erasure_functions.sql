-- See RELEASE-v0.3.0 for the definitions to restore if DB behaviour is rolled back.
-- Full erasure is shared by self-service removal, rep deletion and daily retention.

create or replace function public.delete_session(p_session_id uuid, p_user_id uuid)
returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $fn$
declare
  v_session public.sessions;
  v_visitor_hash text;
begin
  select * into v_session from public.sessions
   where id = p_session_id and user_id = p_user_id for update;
  if not found then return false; end if;

  -- Serialize with portfolio shares before removing any leads.
  update public.cards set status = 'voided' where id = v_session.card_id;
  select visitor_token_hash into v_visitor_hash
    from public.prospect_removals where session_id = p_session_id;
  delete from public.card_leads
   where card_id = v_session.card_id
     and visitor_token_hash in (
       v_session.prospect_visit_token_hash, v_session.prospect_answer_token_hash, v_visitor_hash
     );

  -- Session locks serialize this with deliveries that know the session, directly or
  -- through a booking. Save the hashes before deleting their source rows.
  insert into public.erased_booking_uids(uid_hash)
  select encode(sha256(convert_to(provider_event_id, 'UTF8')), 'hex')
    from public.bookings where session_id = p_session_id and provider = 'cal.com'
  on conflict do nothing;
  delete from public.bookings where session_id = p_session_id;

  update public.prospect_removals
     set status = 'erased', session_id = null, visitor_token_hash = null
   where session_id = p_session_id;
  -- Chat, events, drafts, ratings, requests and jobs cascade.
  delete from public.sessions where id = p_session_id;
  return true;
end $fn$;

drop function public.prospect_remove_session(uuid, uuid, text);
create function public.prospect_remove_session(
  p_session_id uuid, p_user_id uuid, p_proof text, p_visitor_token_hash text default null
) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $fn$
declare
  v_session public.sessions;
begin
  select * into v_session from public.sessions
   where id = p_session_id and user_id = p_user_id for update;
  if not found then return false; end if;

  if p_proof = 'first_visit' and v_session.erasure_requested_at is not null then
    return true; -- A retry neither creates another notice nor restarts the clock.
  end if;

  update public.cards set prospect_details_removed = true where id = v_session.card_id;
  if v_session.erasure_requested_at is null then
    insert into public.prospect_removals(user_id, event_id, proof, status, session_id, visitor_token_hash)
    values (p_user_id, v_session.event_id, p_proof, 'pending', p_session_id, p_visitor_token_hash);
  end if;

  if p_proof = 'first_visit' then
    update public.sessions set erasure_requested_at = now() where id = p_session_id;
    return true;
  end if;

  return public.delete_session(p_session_id, p_user_id);
end $fn$;

create function public.restore_prospect_removal(p_removal_id uuid, p_user_id uuid)
returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $fn$
declare
  v_session public.sessions;
begin
  select s.* into v_session
    from public.sessions s
    join public.prospect_removals r on r.session_id = s.id
   where r.id = p_removal_id and r.user_id = p_user_id and r.status = 'pending'
     and s.user_id = p_user_id
     for update of s;
  if not found or v_session.erasure_requested_at is null
     or v_session.erasure_requested_at <= clock_timestamp() - interval '7 days' then
    return false;
  end if;

  -- Recheck the same notice after locking the session: a competing restore may
  -- have already cleared it and a new removal could be pending on that session.
  update public.prospect_removals
     set status = 'restored', session_id = null, visitor_token_hash = null
   where id = p_removal_id and session_id = v_session.id and status = 'pending';
  if not found then return false; end if;

  update public.sessions set erasure_requested_at = null where id = v_session.id;
  update public.cards set prospect_details_removed = false where id = v_session.card_id;
  return true;
end $fn$;

revoke execute on function public.prospect_remove_session(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.prospect_remove_session(uuid, uuid, text, text) to service_role;
revoke execute on function public.restore_prospect_removal(uuid, uuid) from public, anon, authenticated;
grant execute on function public.restore_prospect_removal(uuid, uuid) to service_role;

drop function public.save_card_lead(uuid, uuid, text, text, text, text, text, boolean, text, boolean);
create function public.save_card_lead(
  p_card_id uuid,
  p_expected_owner uuid,
  p_name text,
  p_email text,
  p_phone text,
  p_company text,
  p_note text,
  p_card_unverified boolean,
  p_consent_version text,
  p_notify boolean,
  p_visitor_token_hash text default null
) returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $fn$
declare
  v_card public.cards;
  v_lead_id uuid;
begin
  -- Serialize with ops_reassign_card before checking the owner resolved by the route.
  select * into v_card from public.cards where id = p_card_id for update;
  if not found or v_card.user_id is distinct from p_expected_owner then
    raise exception 'card_owner_changed' using errcode = 'P0001';
  end if;

  if v_card.prospect_details_removed then
    raise exception 'card_removed' using errcode = 'P0002';
  end if;

  insert into public.card_leads (
    user_id, card_id, name, email, phone, company, note, card_unverified, consent_version, visitor_token_hash
  ) values (
    v_card.user_id, p_card_id, p_name, p_email, p_phone, p_company, p_note, p_card_unverified,
    p_consent_version, p_visitor_token_hash
  )
  on conflict (card_id, email) do nothing
  returning id into v_lead_id;

  if v_lead_id is not null and p_notify then
    insert into public.jobs (type, user_id, lead_id)
    values ('notify_card_lead', v_card.user_id, v_lead_id);
  end if;
  return v_lead_id is not null;
end $fn$;

revoke execute on function public.save_card_lead(uuid, uuid, text, text, text, text, text, boolean, text, boolean, text)
  from public, anon, authenticated;
grant execute on function public.save_card_lead(uuid, uuid, text, text, text, text, text, boolean, text, boolean, text)
  to service_role;

create or replace function public.replace_prospect_request(
  p_session_id uuid,
  p_kind text,
  p_channel text,
  p_contact_value text,
  p_best_time text,
  p_consent_version text,
  p_requester_token_hash text,
  p_answer_token_hash text
) returns public.prospect_requests
language plpgsql security definer set search_path = public, pg_temp
as $fn$
declare
  v_session public.sessions;
  v_request public.prospect_requests;
  v_answer_owner boolean;
begin
  select * into v_session from public.sessions
  where id = p_session_id and status = 'active' and erasure_requested_at is null for update;
  if not found then raise exception 'request_not_ready' using errcode = 'P0002'; end if;
  if v_session.followup_outcome in ('dropped', 'replied') or exists (
    select 1 from public.bookings where session_id = p_session_id
    and status in ('confirmed', 'rescheduled')
  ) then raise exception 'request_closed' using errcode = 'P0001'; end if;
  if v_session.details_completed_at is null and
     (v_session.first_viewed_at is null or v_session.first_viewed_at <= now() - interval '24 hours') then
    raise exception 'request_not_ready' using errcode = 'P0002';
  end if;
  v_answer_owner := coalesce(v_session.prospect_answer_token_hash = p_answer_token_hash, false);
  if exists (select 1 from public.prospect_requests
             where session_id = p_session_id and status = 'open'
               and requester_token_hash <> p_requester_token_hash)
     and not v_answer_owner then
    raise exception 'request_given' using errcode = 'P0001';
  end if;
  update public.prospect_requests set status = 'withdrawn'
  where session_id = p_session_id and status = 'open';
  insert into public.prospect_requests
    (session_id, kind, channel, contact_value, best_time, consent_version, requester_token_hash)
  values
    (p_session_id, p_kind, p_channel, p_contact_value, p_best_time, p_consent_version, p_requester_token_hash)
  returning * into v_request;
  -- A new explicit request counts as activity for the existing retention clock.
  update public.sessions set updated_at = now() where id = p_session_id;
  return v_request;
end $fn$;

create or replace function public.record_booking(
  p_uid             text,
  p_status          text,
  p_session_id      uuid,
  p_starts_at       timestamptz,
  p_email           text,
  p_name            text,
  p_rescheduled_from text
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_session         uuid;
  v_old_status      text;
  v_linked          uuid;
  v_missing_session boolean;
  v_erased          boolean;
begin
  -- An unseen UID has no booking row to lock yet.
  perform pg_advisory_xact_lock(hashtextextended('booking:' || p_uid, 0));

  select id into v_session from public.sessions where id = p_session_id for share;
  -- A late delivery can arrive after the session and its bookings were deleted.
  v_missing_session := p_session_id is not null and v_session is null;

  -- A cancellation may omit the session metadata. Lock its stored session
  -- before the booking row, in the same order as delete_session.
  select session_id into v_linked
    from public.bookings
   where provider = 'cal.com' and provider_event_id = p_uid;
  if v_linked is distinct from v_session then
    perform 1 from public.sessions where id = v_linked for share;
  end if;

  select status, session_id into v_old_status, v_linked
    from public.bookings
   where provider = 'cal.com' and provider_event_id = p_uid
   for update;

  -- Check after the session and booking locks. An erasure might have committed
  -- while this delivery was waiting, including a cancellation with no session metadata.
  -- An erased UID may still be recorded (the rep keeps the slot), but never with PII.
  v_erased := exists (
    select 1 from public.erased_booking_uids
     where uid_hash = encode(sha256(convert_to(p_uid, 'UTF8')), 'hex')
  );
  if v_erased then
    v_missing_session := true;
    v_session := null;
  end if;

  insert into public.bookings
    (session_id, provider, provider_event_id, prospect_email, prospect_name, starts_at, status)
  values
    (v_session, 'cal.com', p_uid,
     case when not v_missing_session then p_email end,
     case when not v_missing_session then p_name end,
     p_starts_at, p_status)
  on conflict (provider, provider_event_id) do update
     set status         = excluded.status,
         starts_at      = coalesce(excluded.starts_at, bookings.starts_at),
         prospect_email = case when (v_missing_session and bookings.session_id is null) or v_erased then null
                               else coalesce(excluded.prospect_email, bookings.prospect_email) end,
         prospect_name  = case when (v_missing_session and bookings.session_id is null) or v_erased then null
                               else coalesce(excluded.prospect_name, bookings.prospect_name) end,
         session_id     = case when v_erased then null else coalesce(bookings.session_id, excluded.session_id) end;

  -- The booking this one replaces keeps its row, marked rescheduled.
  if p_rescheduled_from is not null then
    update public.bookings
       set status = 'rescheduled'
     where provider = 'cal.com'
       and provider_event_id = p_rescheduled_from
       and status <> 'rescheduled';
  end if;

  v_linked := coalesce(v_linked, v_session);

  if v_old_status is distinct from p_status and v_linked is not null then
    insert into public.session_events(session_id, type, meta)
    values (v_linked,
            case when p_status = 'cancelled' then 'booking_cancelled' else 'booking_created' end,
            jsonb_build_object('uid', p_uid, 'starts_at', p_starts_at));
  end if;

  return case
    when v_old_status is null then 'created'
    when v_old_status is distinct from p_status then 'updated'
    else 'unchanged'
  end;
end $fn$;

create or replace function public.purge_expired_sessions(p_months int, p_now timestamptz default now())
returns int
language plpgsql security definer set search_path = public, pg_temp
as $fn$
declare
  v_ids uuid[];
  v_session record;
  v_count int := 0;
begin
  if p_months is null or p_months < 1 then
    raise exception 'retention must be at least one month';
  end if;

  -- An approved pilot request is an active access grant.
  delete from public.early_access_requests
   where approved_at is null
     and greatest(created_at, updated_at) < p_now - make_interval(months => 12);

  delete from public.bookings
   where session_id is null
     and coalesce(starts_at, created_at) < p_now - make_interval(months => 12);

  -- Collect bounded candidates and lock sessions before their dependent rows.
  select array_agg(candidate.id) into v_ids
    from (
      select s.id
        from public.sessions s
       where s.erasure_requested_at <= p_now - interval '7 days'
          or (
            s.erasure_requested_at is null
            and greatest(s.updated_at, s.registered_at, coalesce(s.first_viewed_at, s.registered_at))
                < p_now - make_interval(months => p_months)
            and not exists (
              select 1 from public.bookings b
               where b.session_id = s.id and b.status in ('confirmed', 'rescheduled')
            )
          )
       order by s.erasure_requested_at asc nulls last, s.id
       for update of s skip locked
       limit 500
    ) candidate;

  -- Recheck bookings with a fresh snapshot after locking. Pending erasure takes
  -- priority over active bookings and the ordinary activity-based cutoff.
  for v_session in
    select s.id, s.user_id from public.sessions s
     where s.id = any(v_ids)
       and (s.erasure_requested_at is not null or not exists (
         select 1 from public.bookings b
          where b.session_id = s.id and b.status in ('confirmed', 'rescheduled')
       ))
     order by s.id
  loop
    if public.delete_session(v_session.id, v_session.user_id) then
      v_count := v_count + 1;
    end if;
  end loop;

  -- The lead foreign key also removes queued and completed notification jobs.
  delete from public.card_leads
   where greatest(created_at, consent_at) < p_now - make_interval(months => p_months);

  return v_count;
end $fn$;
