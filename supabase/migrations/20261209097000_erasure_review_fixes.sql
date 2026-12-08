set local lock_timeout = '5s';

-- Review fixes for the erasure work (20261209094000 to 20261209096000). All of it replaces
-- functions or policies; there is no schema change. To roll back, restore the definitions in
-- 20261209095000 (record_booking, save_card_lead, purge_expired_sessions), 20261209096000
-- (rate_pitch, mark_followup_sent) and 20261021110000 (answer_chat_question),
-- and: drop function public.dismiss_chat_question(bigint, uuid);
-- drop function public.purge_backlog_exists(int, timestamptz);
--
-- Lock order everywhere: session, then card, then rows that belong to either.

-- 1. A reschedule inherits its predecessor's session link, under the predecessor's session
--    lock, so an erasure that wins leaves nothing behind and one that loses deletes both rows.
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
  v_pred            uuid;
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

  -- A reschedule arrives under a new UID and may carry no session metadata. The booking it
  -- replaces knows the session: lock that session now (an erasure holds it for update, so
  -- this waits for one in flight) and take it only if it is still there afterwards.
  if p_rescheduled_from is not null then
    select session_id into v_pred
      from public.bookings
     where provider = 'cal.com' and provider_event_id = p_rescheduled_from;
    if v_pred is not null then
      select id into v_pred from public.sessions where id = v_pred for share;
    end if;
  end if;

  select status, session_id into v_old_status, v_linked
    from public.bookings
   where provider = 'cal.com' and provider_event_id = p_uid
   for update;

  if v_session is null and not v_missing_session and v_linked is null then
    v_session := v_pred;
  end if;

  -- Check after the session and booking locks. An erasure might have committed while this
  -- delivery waited: it tombstones both the erased booking's UID and, through the lock above,
  -- a reschedule of it. An erased UID may still be recorded (the rep keeps the slot), never
  -- with PII.
  v_erased := exists (
    select 1 from public.erased_booking_uids
     where uid_hash in (
       encode(sha256(convert_to(p_uid, 'UTF8')), 'hex'),
       encode(sha256(convert_to(coalesce(p_rescheduled_from, p_uid), 'UTF8')), 'hex')
     )
  );
  if v_missing_session and v_linked is null then v_erased := true; end if;
  if v_erased then
    insert into public.erased_booking_uids(uid_hash)
    values (encode(sha256(convert_to(p_uid, 'UTF8')), 'hex'))
    on conflict do nothing;
    v_missing_session := true;
    v_session := null;
    v_linked := null;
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

-- 2. Setup's unanswered questions: hidden, unanswerable and undismissable with their session.
-- The authenticated role has no grant on chat_unanswered (T-017), so its policies are inert and
-- left as they are; every read and write goes through the service role and the functions below.

create or replace function public.answer_chat_question(
  p_id              bigint,
  p_user_id         uuid,
  p_public_question text,
  p_answer          text,
  p_topic           text default 'faq'
)
returns void
language plpgsql
set search_path = public, pg_temp
as $fn$
declare
  v_knowledge_id uuid;
  v_content text;
  v_session_id uuid;
begin
  if p_answer is null or btrim(p_answer) = '' then
    raise exception 'invalid_answer';
  end if;
  if p_public_question is null or btrim(p_public_question) = ''
     or char_length(p_public_question) > 300 then
    raise exception 'invalid_question';
  end if;
  if p_topic is null or p_topic not in ('services', 'pricing', 'faq', 'about', 'niche', 'timeline', 'proof') then
    raise exception 'invalid_topic';
  end if;

  -- Serialize answers even when the rep's first entry for this topic does not exist.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_topic, 0));

  -- Session first, as removal does: a question from a session pending removal (or gone)
  -- is not answerable, so nothing derived from it reaches the shared knowledge.
  select session_id into v_session_id from public.chat_unanswered
   where id = p_id and user_id = p_user_id and resolved_at is null;
  if not found then raise exception 'question_not_found'; end if;
  perform 1 from public.sessions
   where id = v_session_id and user_id = p_user_id
     and status = 'active' and erasure_requested_at is null
   for share;
  if not found then raise exception 'question_not_found'; end if;

  perform 1 from public.chat_unanswered
   where id = p_id and user_id = p_user_id and resolved_at is null
   for update;
  if not found then raise exception 'question_not_found'; end if;

  select id, content into v_knowledge_id, v_content from public.knowledge_base
   where user_id = p_user_id and topic = p_topic and source = 'manual'
   order by created_at limit 1 for update;

  v_content := concat_ws(E'\n\n', nullif(btrim(v_content), ''), btrim(p_public_question) || E'\n' || btrim(p_answer));
  if char_length(v_content) > 20000 then raise exception 'knowledge_too_long'; end if;

  if v_knowledge_id is null then
    insert into public.knowledge_base(user_id, topic, content)
    values (p_user_id, p_topic, v_content);
  else
    update public.knowledge_base set content = v_content where id = v_knowledge_id;
  end if;

  update public.chat_unanswered set resolved_at = now() where id = p_id;
end $fn$;

create function public.dismiss_chat_question(p_id bigint, p_user_id uuid)
returns boolean
language plpgsql
set search_path = public, pg_temp
as $fn$
declare
  v_session_id uuid;
begin
  select session_id into v_session_id from public.chat_unanswered
   where id = p_id and user_id = p_user_id and resolved_at is null;
  if not found then return false; end if;
  perform 1 from public.sessions
   where id = v_session_id and user_id = p_user_id
     and status = 'active' and erasure_requested_at is null
   for share;
  if not found then return false; end if;
  update public.chat_unanswered set resolved_at = now()
   where id = p_id and user_id = p_user_id and resolved_at is null;
  return found;
end $fn$;

revoke all on function public.dismiss_chat_question(bigint, uuid) from public, anon, authenticated;
grant execute on function public.dismiss_chat_question(bigint, uuid) to service_role;

-- 3. Purge: one at a time in the database, and a backlog check the cron can trust.
create or replace function public.purge_expired_sessions(p_months int, p_now timestamptz default now())
returns int
language plpgsql security definer
set search_path = public, pg_temp
set lock_timeout = '10s'
as $fn$
declare
  v_ids uuid[];
  v_session record;
  v_count int := 0;
begin
  if p_months is null or p_months < 1 then
    raise exception 'retention must be at least one month';
  end if;

  -- A second purge (a cron run whose lease lapsed) does nothing; the backlog check below
  -- tells the cron there is still work, so it tries again.
  if not pg_try_advisory_xact_lock(hashtextextended('purge_expired_sessions', 0)) then
    return 0;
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
       where s.erasure_requested_at <= p_now - interval '168 hours'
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

-- True while any session is still due for deletion, including one a worker held locked
-- during the batch (skipped, so not counted). The cron marks the day done only when false.
create function public.purge_backlog_exists(p_months int, p_now timestamptz default now())
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $fn$
  select exists (
    select 1 from public.sessions s
     where s.erasure_requested_at <= p_now - interval '168 hours'
        or (
          s.erasure_requested_at is null
          and greatest(s.updated_at, s.registered_at, coalesce(s.first_viewed_at, s.registered_at))
              < p_now - make_interval(months => p_months)
          and not exists (
            select 1 from public.bookings b
             where b.session_id = s.id and b.status in ('confirmed', 'rescheduled')
          )
        )
  );
$fn$;

revoke execute on function public.purge_backlog_exists(int, timestamptz) from public, anon, authenticated;
grant execute on function public.purge_backlog_exists(int, timestamptz) to service_role;

-- 4. save_card_lead: session first (the card's live one), then the card, then recheck both.
create or replace function public.save_card_lead(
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
  p_visitor_token_hash text
) returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $fn$
declare
  v_card public.cards;
  v_lead_id uuid;
  v_session_id uuid;
begin
  -- The order removal uses: session, then card. A share lock is enough here; the lead's
  -- foreign key would take one anyway, but only after the card lock.
  perform 1 from public.sessions where card_id = p_card_id and status = 'active' for share;

  -- Serialize with ops_reassign_card before checking the owner resolved by the route.
  select * into v_card from public.cards where id = p_card_id for update;
  if not found or v_card.user_id is distinct from p_expected_owner then
    raise exception 'card_owner_changed' using errcode = 'P0001';
  end if;

  if v_card.prospect_details_removed then
    raise exception 'card_removed' using errcode = 'P0002';
  end if;

  -- Both locks held: choose the live session now. One that appeared after the first lookup
  -- (no lock was taken on it) is locked here; the card lock keeps a second from appearing.
  select id into v_session_id from public.sessions
   where card_id = p_card_id and status = 'active'
     and (
       (prospect_visit_token_hash is null and prospect_answer_token_hash is null)
       or (p_visitor_token_hash is not null
           and p_visitor_token_hash in (prospect_visit_token_hash, prospect_answer_token_hash))
     )
   for share;

  insert into public.card_leads (
    user_id, card_id, name, email, phone, company, note, card_unverified, consent_version,
    visitor_token_hash, session_id
  ) values (
    v_card.user_id, p_card_id, p_name, p_email, p_phone, p_company, p_note, p_card_unverified,
    p_consent_version, p_visitor_token_hash, v_session_id
  )
  on conflict (card_id, email) do nothing
  returning id into v_lead_id;

  if v_lead_id is not null and p_notify then
    insert into public.jobs (type, user_id, lead_id)
    values ('notify_card_lead', v_card.user_id, v_lead_id);
  end if;
  return v_lead_id is not null;
end $fn$;

-- 5. Writes that copy or stamp a session lock it first and check it is live.
create or replace function public.rate_pitch(
  p_session_id uuid,
  p_user_id    uuid,
  p_rating     smallint,
  p_reason     text
) returns public.pitch_ratings
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_session public.sessions;
  v_row     public.pitch_ratings;
begin
  -- Shared with removal's update lock: a removal that commits first is seen here.
  select * into v_session
    from public.sessions
   where id = p_session_id and user_id = p_user_id and status = 'active'
     and erasure_requested_at is null
   for share;

  if not found then
    raise exception 'session_not_found' using errcode = 'P0002';
  end if;

  if v_session.generated_pitch is null then
    raise exception 'nothing_to_rate' using errcode = 'P0001';
  end if;

  insert into public.pitch_ratings
    (session_id, user_id, pitch, model, prompt, rating, reason)
  values
    (p_session_id, p_user_id, v_session.generated_pitch, v_session.generated_pitch_model,
     v_session.generated_pitch_prompt, p_rating, nullif(btrim(p_reason), ''))
  on conflict (session_id, md5(pitch)) do update
     set rating   = excluded.rating,
         reason   = excluded.reason,
         rated_at = now()
  returning * into v_row;

  return v_row;
end $fn$;

create or replace function public.mark_followup_sent(p_session_id uuid, p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_updated int;
begin
  -- Lock first so the already-sent path is guarded like the first send.
  perform 1 from public.sessions
   where id = p_session_id and user_id = p_user_id
     and status = 'active' and erasure_requested_at is null
   for update;
  if not found then return false; end if;

  update public.sessions
     set followup_sent_at = now()
   where id = p_session_id
     and user_id = p_user_id
     and status = 'active' and erasure_requested_at is null
     and followup_sent_at is null
     and followup_outcome is null;

  get diagnostics v_updated = row_count;
  if v_updated = 1 then
    insert into public.session_events(session_id, type) values (p_session_id, 'followup_sent');
  end if;

  if exists (
    select 1 from public.sessions
     where id = p_session_id and user_id = p_user_id and status = 'active' and erasure_requested_at is null
       and followup_outcome is not null
  ) then
    raise exception 'followup_closed' using errcode = 'P0001';
  end if;

  -- Keep the draft row from the no-tap job in step, if there is one.
  update public.followup_drafts
     set sent_at = coalesce(sent_at, now())
   where session_id = p_session_id;

  return true;
end $fn$;
