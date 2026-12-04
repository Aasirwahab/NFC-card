-- T-030: details shared from a card's public portfolio, where there is no prospect
-- session to attach them to (a card not yet registered, a session with no details,
-- or a written-but-unverified sticker). One row per card and email address.
--
-- Rollback (drops every stored lead): drop table public.card_leads;
--
-- A lead from an unverified sticker is stored for the card's owner and claims
-- nothing: no session, no tap, no card status change. `card_unverified` records
-- that the sticker had not been checked when the details arrived.
-- Application access is the service role only (as every public route does); no
-- API role holds any grant, so RLS has no policy to evaluate.

create table public.card_leads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  card_id uuid not null references public.cards(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 100),
  email text not null check (
    length(email) <= 254 and email = lower(email)
    and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ),
  phone text check (phone is null or phone ~ '^\+447[1-57-9][0-9]{8}$'),
  company text check (company is null or length(company) <= 100),
  note text check (note is null or length(note) <= 300),
  card_unverified boolean not null default false,
  consent_version text not null,
  consent_at timestamptz not null default now(),
  notified_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index card_leads_one_per_email on public.card_leads(card_id, email);
create index card_leads_owner on public.card_leads(user_id, created_at desc);

alter table public.card_leads enable row level security;
revoke all on public.card_leads from public, anon, authenticated;
grant all on public.card_leads to service_role;
