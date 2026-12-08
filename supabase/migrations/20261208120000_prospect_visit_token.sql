-- Rollback:
-- alter table public.sessions drop column prospect_visit_token_hash;
--
-- Proof for "Remove my details" from a prospect who never submitted anything: the first
-- browser to open a physical card's page gets a private HttpOnly token (route
-- /api/landing/[code]/visit); only its SHA-256 hash is kept here. No personal data.
--
-- The CHECK is added NOT VALID, then validated: validating takes only a light lock, where
-- an inline CHECK scans the whole sessions table while holding ACCESS EXCLUSIVE.
alter table public.sessions add column prospect_visit_token_hash text;
alter table public.sessions
  add constraint sessions_prospect_visit_token_hash_check
  check (prospect_visit_token_hash is null or prospect_visit_token_hash ~ '^[a-f0-9]{64}$')
  not valid;
alter table public.sessions validate constraint sessions_prospect_visit_token_hash_check;
