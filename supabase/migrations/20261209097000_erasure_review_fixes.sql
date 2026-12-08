set local lock_timeout = '5s';

-- Review fixes for the erasure work (20261209094000 to 20261209096000). All of it replaces
-- functions or policies; there is no schema change. To roll back, restore the definitions in
-- 20261209095000 (record_booking, save_card_lead, purge_expired_sessions), 20261209096000
-- (rate_pitch, mark_followup_sent) and 20261021110000 (answer_chat_question),
-- and: drop function public.dismiss_chat_question(bigint, uuid);
-- drop function public.purge_backlog_exists(int, timestamptz);
-- drop function public.lock_card(uuid);
-- drop index public.bookings_rescheduled_from; alter table public.bookings drop column rescheduled_from_uid;
-- (the 3-argument purge_expired_sessions is dropped and the 2-argument one restored from 20261209095000).
-- Also restored from their own files: delete_session, prospect_remove_session,
-- restore_prospect_removal (20261209095000), release_card, void_session (20261209096000),
-- register_card (20260921000600), complete_enrichment (20260922090000), record_chat_turn
-- (20260922093000), record_assistant_turn (20261114100000), save_followup_draft (20260928090000).
--
-- Lock order everywhere: the card's advisory lock first (lock_card), then the session, then
-- the card row, then rows that belong to either. The advisory lock is the one serialization
-- point every path shares; row-lock order alone cannot cover a session that appears between
-- two lookups.

alter table public.bookings add column rescheduled_from_uid text;
create index bookings_rescheduled_from on public.bookings(rescheduled_from_uid)
  where rescheduled_from_uid is not null;

create function public.lock_card(p_card_id uuid) returns void
language sql set search_path = public, pg_temp
as $fn$ select pg_advisory_xact_lock(hashtextextended('card:' || p_card_id::text, 0)); $fn$;
revoke execute on function public.lock_card(uuid) from public, anon, authenticated;
grant execute on function public.lock_card(uuid) to service_role;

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
  v_chain           text[];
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
    (session_id, provider, provider_event_id, prospect_email, prospect_name, starts_at, status,
     rescheduled_from_uid)
  values
    (v_session, 'cal.com', p_uid,
     case when not v_missing_session then p_email end,
     case when not v_missing_session then p_name end,
     p_starts_at, p_status, p_rescheduled_from)
  on conflict (provider, provider_event_id) do update
     set status         = excluded.status,
         rescheduled_from_uid = coalesce(bookings.rescheduled_from_uid, excluded.rescheduled_from_uid),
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

  -- Replacements that arrived before this booking was recorded point at it by UID and are
  -- still unlinked. Follow them, and their own replacements, to this session; if this booking
  -- was erased, they were too.
  select coalesce(array_agg(uid), '{}') into v_chain from (
    with recursive chain(uid) as (
      select b.provider_event_id from public.bookings b
       where b.provider = 'cal.com' and b.rescheduled_from_uid = p_uid and b.session_id is null
      union
      select b.provider_event_id from public.bookings b join chain c
        on b.rescheduled_from_uid = c.uid and b.provider = 'cal.com' and b.session_id is null
    ) select uid from chain
  ) c;
  if cardinality(v_chain) > 0 then
    if v_erased then
      insert into public.erased_booking_uids(uid_hash)
      select encode(sha256(convert_to(u, 'UTF8')), 'hex') from unnest(v_chain) u
      on conflict do nothing;
      update public.bookings set prospect_email = null, prospect_name = null
       where provider = 'cal.com' and provider_event_id = any(v_chain);
    elsif v_linked is not null then
      update public.bookings set session_id = v_linked
       where provider = 'cal.com' and provider_event_id = any(v_chain) and session_id is null;
    end if;
  end if;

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
-- p_limit bounds one call (a statement-level bound by size, not by time: the cron picks a
-- small batch so one call stays short; lock_timeout limits each lock wait).
drop function public.purge_expired_sessions(int, timestamptz);
create function public.purge_expired_sessions(
  p_months int, p_now timestamptz default now(), p_limit int default 500
)
returns int
language plpgsql security definer
set search_path = public, pg_temp
set lock_timeout = '10s'
as $fn$
declare
  v_cand record;
  v_session record;
  v_count int := 0;
begin
  if p_months is null or p_months < 1 then
    raise exception 'retention must be at least one month';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'batch must be 1 to 500';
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

  -- Candidates are read without locks: the card's advisory lock must come before the session
  -- row lock, as on every other path. Each is then locked (skipping one a worker holds) and
  -- rechecked against the same predicate, with a fresh snapshot, before it is deleted.
  for v_cand in
    select s.id, s.card_id from public.sessions s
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
     limit p_limit
  loop
    perform public.lock_card(v_cand.card_id);
    select s.id, s.user_id into v_session from public.sessions s
     where s.id = v_cand.id
       and (s.erasure_requested_at <= p_now - interval '168 hours'
         or (s.erasure_requested_at is null
             and greatest(s.updated_at, s.registered_at, coalesce(s.first_viewed_at, s.registered_at))
                 < p_now - make_interval(months => p_months)
             and not exists (
               select 1 from public.bookings b
                where b.session_id = s.id and b.status in ('confirmed', 'rescheduled')
             )))
     for update skip locked;
    if found and public.delete_session(v_session.id, v_session.user_id) then
      v_count := v_count + 1;
    end if;
  end loop;

  -- The lead foreign key also removes queued and completed notification jobs.
  delete from public.card_leads
   where greatest(created_at, consent_at) < p_now - make_interval(months => p_months);

  return v_count;
end $fn$;

revoke execute on function public.purge_expired_sessions(int, timestamptz, int) from public, anon, authenticated;
grant execute on function public.purge_expired_sessions(int, timestamptz, int) to service_role;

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
  -- The card's advisory lock first, as in removal, purge, release, void and registration:
  -- nothing below can then wait on a session that one of them already holds.
  perform public.lock_card(p_card_id);
  perform 1 from public.sessions where card_id = p_card_id and status = 'active' for share;

  -- Serialize with ops_reassign_card before checking the owner resolved by the route.
  select * into v_card from public.cards where id = p_card_id for update;
  if not found or v_card.user_id is distinct from p_expected_owner then
    raise exception 'card_owner_changed' using errcode = 'P0001';
  end if;

  if v_card.prospect_details_removed then
    raise exception 'card_removed' using errcode = 'P0002';
  end if;

  -- All locks held: choose the live session now (registration takes the advisory lock too, so
  -- none can appear between the lookups).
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

-- 6. Erasure paths take the card's advisory lock before any row lock.
create or replace function public.delete_session(p_session_id uuid, p_user_id uuid)
returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $fn$
declare
  v_session public.sessions;
  v_visitor_hash text;
  v_uids text[];
  v_chain text[];
begin
  -- The card's advisory lock before any row lock: the one point every path shares.
  select card_id into v_session.card_id from public.sessions
   where id = p_session_id and user_id = p_user_id;
  if not found then return false; end if;
  perform public.lock_card(v_session.card_id);
  select * into v_session from public.sessions
   where id = p_session_id and user_id = p_user_id for update;
  if not found then return false; end if;

  -- Serialize with portfolio shares before removing any leads.
  perform 1 from public.cards where id = v_session.card_id for update;
  -- Only a live session still holds its card. A voided session's card is already voided, and
  -- a released one went back to stock and may now carry someone else's session: never void it.
  if v_session.status = 'active' then
    update public.cards set status = 'voided' where id = v_session.card_id;
  end if;
  select visitor_token_hash into v_visitor_hash
    from public.prospect_removals where session_id = p_session_id;
  -- Leads left while this session was live go with it (also cascaded by the foreign key);
  -- older ones are matched by the visitor's token hash.
  delete from public.card_leads where session_id = p_session_id;
  delete from public.card_leads
   where card_id = v_session.card_id
     and visitor_token_hash in (
       v_session.prospect_visit_token_hash, v_session.prospect_answer_token_hash, v_visitor_hash
     );
  -- Leads saved before v0.3.0 carry neither link. On this card, one left since this session
  -- was registered under an email the prospect gave (the rep's record or their own answers)
  -- is theirs; card_leads.email is stored lower-case. prospect_remove_session links these
  -- first, so they are hidden during the grace period too.
  delete from public.card_leads
   where card_id = v_session.card_id
     and session_id is null and visitor_token_hash is null
     and created_at >= v_session.registered_at
     and email in (lower(btrim(v_session.prospect_email)),
                   lower(btrim(v_session.prospect_submitted_email)));

  -- Session locks serialize this with deliveries that know the session, directly or
  -- through a booking. Save the hashes before deleting their source rows.
  insert into public.erased_booking_uids(uid_hash)
  select encode(sha256(convert_to(provider_event_id, 'UTF8')), 'hex')
    from public.bookings where session_id = p_session_id and provider = 'cal.com'
  on conflict do nothing;
  -- Replacements of these bookings that arrived before their session was known are still
  -- unlinked: scrub them and tombstone their UIDs too, along the whole chain.
  select coalesce(array_agg(provider_event_id), '{}') into v_uids
    from public.bookings where session_id = p_session_id and provider = 'cal.com';
  if cardinality(v_uids) > 0 then
    select coalesce(array_agg(uid), '{}') into v_chain from (
      with recursive chain(uid) as (
        select b.provider_event_id from public.bookings b
         where b.provider = 'cal.com' and b.rescheduled_from_uid = any(v_uids)
        union
        select b.provider_event_id from public.bookings b join chain c
          on b.rescheduled_from_uid = c.uid and b.provider = 'cal.com'
      ) select uid from chain
    ) c;
    insert into public.erased_booking_uids(uid_hash)
    select encode(sha256(convert_to(u, 'UTF8')), 'hex') from unnest(v_chain) u
    on conflict do nothing;
    update public.bookings set prospect_email = null, prospect_name = null, session_id = null
     where provider = 'cal.com' and provider_event_id = any(v_chain) and session_id is distinct from p_session_id;
  end if;
  delete from public.bookings where session_id = p_session_id;

  update public.prospect_removals
     set status = 'erased', session_id = null, visitor_token_hash = null
   where session_id = p_session_id;
  -- Chat, events, drafts, ratings, requests and jobs cascade.
  delete from public.sessions where id = p_session_id;
  return true;
end $fn$;


create or replace function public.prospect_remove_session(
  p_session_id uuid, p_user_id uuid, p_proof text, p_visitor_token_hash text default null
) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $fn$
declare
  v_session public.sessions;
begin
  select card_id into v_session.card_id from public.sessions
   where id = p_session_id and user_id = p_user_id and status = 'active';
  if not found then return false; end if;
  perform public.lock_card(v_session.card_id);
  -- Only the card's live session: a voided or released one no longer owns the card, which may
  -- already carry another prospect's session.
  select * into v_session from public.sessions
   where id = p_session_id and user_id = p_user_id and status = 'active' for update;
  if not found then return false; end if;

  if p_proof = 'first_visit' and v_session.erasure_requested_at is not null then
    return true; -- A retry neither creates another notice nor restarts the clock.
  end if;

  update public.cards set prospect_details_removed = true where id = v_session.card_id;
  -- The visitor's own leads follow the session from now on, even after a restore clears the hash.
  if p_visitor_token_hash is not null then
    update public.card_leads set session_id = p_session_id
     where card_id = v_session.card_id and visitor_token_hash = p_visitor_token_hash
       and session_id is null;
  end if;
  -- The same rule delete_session uses for leads from before v0.3.0, which carry no link.
  update public.card_leads set session_id = p_session_id
   where card_id = v_session.card_id
     and session_id is null and visitor_token_hash is null
     and created_at >= v_session.registered_at
     and email in (lower(btrim(v_session.prospect_email)),
                   lower(btrim(v_session.prospect_submitted_email)));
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


create or replace function public.restore_prospect_removal(p_removal_id uuid, p_user_id uuid)
returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $fn$
declare
  v_session public.sessions;
begin
  select s.card_id into v_session.card_id
    from public.sessions s
    join public.prospect_removals r on r.session_id = s.id
   where r.id = p_removal_id and r.user_id = p_user_id;
  if not found then return false; end if;
  perform public.lock_card(v_session.card_id);
  select s.* into v_session
    from public.sessions s
    join public.prospect_removals r on r.session_id = s.id
   where r.id = p_removal_id and r.user_id = p_user_id and r.status = 'pending'
     and s.user_id = p_user_id and s.status = 'active'
     for update of s;
  if not found or v_session.erasure_requested_at is null
     or v_session.erasure_requested_at <= clock_timestamp() - interval '168 hours' then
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


create or replace function public.release_card(
  p_session_id uuid,
  p_user_id    uuid
) returns public.sessions
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_session public.sessions;
begin
  select card_id into v_session.card_id from public.sessions
   where id = p_session_id and user_id = p_user_id;
  if found then perform public.lock_card(v_session.card_id); end if;

  update public.sessions
     set status = 'voided'
   where id = p_session_id
     and user_id = p_user_id
     and status = 'active'
     and erasure_requested_at is null
     and details_completed_at is null
     and first_viewed_at is null
     and view_count = 0
  returning * into v_session;

  if not found then
    raise exception 'card_not_releasable' using errcode = 'P0002';
  end if;

  -- A card goes back to stock clean: the next session must never inherit a removal.
  update public.cards set status = 'available', prospect_details_removed = false
   where id = v_session.card_id;

  update public.jobs
     set status = 'dead', last_error = 'card_released'
   where session_id = p_session_id and status in ('queued','running');

  insert into public.session_events(session_id, type)
  values (p_session_id, 'released');

  return v_session;
end $fn$;

create or replace function public.void_session(
  p_session_id uuid,
  p_user_id    uuid
) returns public.sessions
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_session public.sessions;
begin
  select card_id into v_session.card_id from public.sessions
   where id = p_session_id and user_id = p_user_id;
  if found then perform public.lock_card(v_session.card_id); end if;

  update public.sessions
     set status = 'voided'
   where id = p_session_id and user_id = p_user_id and status = 'active'
     and erasure_requested_at is null
  returning * into v_session;

  if not found then
    raise exception 'session_not_found' using errcode = 'P0002';
  end if;

  update public.cards set status = 'voided' where id = v_session.card_id;

  -- Any pending enrichment for a voided session is pointless work.
  update public.jobs
     set status = 'dead', last_error = 'session_voided'
   where session_id = p_session_id and status in ('queued','running');

  insert into public.session_events(session_id, type)
  values (p_session_id, 'voided');

  return v_session;
end $fn$;

create or replace function public.register_card(
  p_session_id    uuid,      -- generated on the device (§15.4)
  p_code          text,
  p_event_id      uuid,
  p_user_id       uuid,
  p_registered_by text,
  p_first_name    text default null
) returns public.sessions
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_card    public.cards;
  v_seq     int;
  v_session public.sessions;
begin
  -- 1. Idempotency: this exact client-generated id already landed. Returning the
  --    existing row is what makes an offline outbox flush safe to repeat (§17.1).
  select * into v_session
    from public.sessions
   where id = p_session_id and user_id = p_user_id;
  if found then
    return v_session;
  end if;

  -- 2. Claim the card: its advisory lock first (removal, lead saving and purge take it too),
  --    then the row lock.
  select id into v_card.id from public.cards where code = p_code and user_id = p_user_id;
  if found then perform public.lock_card(v_card.id); end if;
  select * into v_card
    from public.cards
   where code = p_code and user_id = p_user_id
   for update;
  if not found then
    raise exception 'card_not_found' using errcode = 'P0002';
  end if;
  if v_card.status <> 'available' then
    raise exception 'card_already_assigned' using errcode = 'P0001';
  end if;

  -- 3. Take the next per-event sequence number under a row lock. RETURNING gives
  --    the new value, so subtracting one yields the number this card gets.
  update public.events
     set next_card_sequence = next_card_sequence + 1
   where id = p_event_id and user_id = p_user_id
  returning next_card_sequence - 1 into v_seq;
  if v_seq is null then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;

  update public.cards set status = 'assigned' where id = v_card.id;

  insert into public.sessions (id, user_id, card_id, event_id,
                               event_sequence_number, colour_tag,
                               prospect_name, registered_by)
  values (p_session_id, p_user_id, v_card.id, p_event_id,
          v_seq, public.colour_for_sequence(v_seq),
          p_first_name, p_registered_by)
  returning * into v_session;

  insert into public.session_events(session_id, type)
  values (v_session.id, 'registered');

  return v_session;
end $fn$;

-- 7. Final writes check the erasure flag under a session lock shared with removal.
create or replace function public.complete_enrichment(
  p_session_id uuid,
  p_research   jsonb,
  p_pitch      text,
  p_model      text,
  p_revision   int  default null,
  p_prompt     text default null
) returns text
language plpgsql
set search_path = public, pg_temp
as $fn$
declare
  v_session public.sessions;
begin
  select * into v_session from public.sessions where id = p_session_id for update;

  if not found then return 'missing'; end if;
  if v_session.status <> 'active' or v_session.erasure_requested_at is not null then
    return 'inactive';
  end if;
  if p_revision is not null and v_session.details_revision <> p_revision then return 'stale'; end if;
  if v_session.enrichment_status = 'completed' then return 'replay'; end if;

  update public.sessions
     set enrichment_status       = 'completed',
         research                = p_research,
         generated_pitch         = p_pitch,
         generated_pitch_model   = p_model,
         generated_pitch_prompt  = p_prompt,
         enrichment_completed_at = now(),
         enrichment_last_error   = null
   where id = p_session_id;

  insert into public.session_events(session_id, type, meta)
  values (p_session_id, 'enrichment_completed',
          jsonb_build_object('model', p_model, 'prompt', p_prompt));

  return 'committed';
end $fn$;

-- A turn for a session pending removal is dropped, not stored.
create or replace function public.record_chat_turn(
  p_session_id uuid,
  p_question   text,
  p_answer     text
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
begin
  perform 1 from public.sessions where id = p_session_id and erasure_requested_at is not null for share;
  if found then return; end if;

  insert into public.chat_messages(session_id, role, content)
  values (p_session_id, 'user', p_question);

  insert into public.chat_messages(session_id, role, content)
  values (p_session_id, 'assistant', p_answer);

  insert into public.session_events(session_id, type)
  values (p_session_id, 'chat_turn');
end $fn$;

create or replace function public.record_assistant_turn(
  p_session_id uuid,
  p_question text,
  p_answer text,
  p_source_topics text[] default '{}'
) returns void
language plpgsql
set search_path = public, pg_temp
as $fn$
begin
  perform 1 from public.sessions where id = p_session_id and erasure_requested_at is not null for share;
  if found then return; end if;

  insert into public.chat_messages(session_id, role, content)
  values (p_session_id, 'user', p_question);

  insert into public.chat_messages(session_id, role, content, source_topics)
  values (p_session_id, 'assistant', p_answer, p_source_topics);

  insert into public.session_events(session_id, type)
  values (p_session_id, 'chat_turn');
end $fn$;

create or replace function public.save_followup_draft(
  p_session_id uuid,
  p_channel    text,
  p_text       text
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_inserted int;
begin
  perform 1 from public.sessions where id = p_session_id and erasure_requested_at is not null for share;
  if found then return false; end if;

  insert into public.followup_drafts(session_id, channel, draft_text)
  values (p_session_id, p_channel, p_text)
  on conflict (session_id) do nothing;

  get diagnostics v_inserted = row_count;
  if v_inserted = 1 then
    insert into public.session_events(session_id, type, meta)
    values (p_session_id, 'followup_drafted', jsonb_build_object('channel', p_channel));
  end if;
  return v_inserted = 1;
end $fn$;
