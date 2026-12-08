set local lock_timeout = '5s';

-- Rollback (additive; old code ignores all of it):
-- drop table public.erased_booking_uids;
-- alter table public.prospect_removals drop column visitor_token_hash, drop column session_id, drop column status;
-- alter table public.card_leads drop column session_id, drop column visitor_token_hash;
-- alter table public.cards drop column prospect_details_removed;
-- alter table public.sessions drop column erasure_requested_at;

-- Nullable columns and constant defaults are metadata-only on the supported Postgres.
alter table public.sessions add column erasure_requested_at timestamptz;
alter table public.cards add column prospect_details_removed boolean not null default false;
-- session_id ties the prospect's own lead to their session, so every erasure path
-- (self-service, restore then delete, rep delete, 12-month purge) removes it with the session. The constraints are NOT VALID here and validated in 20261209095000.
alter table public.card_leads
  add column visitor_token_hash text,
  add column session_id uuid,
  add constraint card_leads_session_id_fkey
    foreign key (session_id) references public.sessions(id) on delete cascade not valid,
  add constraint card_leads_visitor_token_hash_check
    check (visitor_token_hash is null or visitor_token_hash ~ '^[a-f0-9]{64}$') not valid;
create index card_leads_session on public.card_leads(session_id);
alter table public.prospect_removals
  add column status text not null default 'erased' check (status in ('pending', 'restored', 'erased')),
  add column session_id uuid unique references public.sessions(id) on delete set null,
  add column visitor_token_hash text,
  add constraint prospect_removals_visitor_token_hash_check
    check (visitor_token_hash is null or visitor_token_hash ~ '^[a-f0-9]{64}$') not valid;

-- Keep only a one-way hash of Cal.com's UID, with no attendee, session, or booking data.
create table public.erased_booking_uids (
  uid_hash text primary key
);
alter table public.erased_booking_uids enable row level security;
revoke all on public.erased_booking_uids from public, anon, authenticated;
grant all on public.erased_booking_uids to service_role;
