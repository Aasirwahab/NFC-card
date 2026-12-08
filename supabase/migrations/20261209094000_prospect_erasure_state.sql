set local lock_timeout = '5s';

-- Nullable columns and constant defaults are metadata-only on the supported Postgres.
alter table public.sessions add column erasure_requested_at timestamptz;
alter table public.cards add column prospect_details_removed boolean not null default false;
alter table public.card_leads add column visitor_token_hash text;
alter table public.prospect_removals
  add column status text not null default 'erased' check (status in ('pending', 'restored', 'erased')),
  add column session_id uuid unique references public.sessions(id) on delete set null,
  add column visitor_token_hash text;

-- Keep only a one-way hash of Cal.com's UID, with no attendee, session, or booking data.
create table public.erased_booking_uids (
  uid_hash text primary key
);
alter table public.erased_booking_uids enable row level security;
revoke all on public.erased_booking_uids from public, anon, authenticated;
grant all on public.erased_booking_uids to service_role;
