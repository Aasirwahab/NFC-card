-- Apply this file on its own, outside a transaction (psql without -1, or the Supabase SQL
-- editor one statement at a time): CREATE INDEX CONCURRENTLY cannot run inside one. It builds
-- the index without blocking bookings writes. It is safe to run before or after
-- 20261209097000, and `if not exists` makes a rerun harmless. If it fails halfway it leaves an
-- INVALID index: drop it (`drop index concurrently public.bookings_rescheduled_from`) and rerun.
-- Rollback: drop index concurrently public.bookings_rescheduled_from;
create index concurrently if not exists bookings_rescheduled_from
  on public.bookings(rescheduled_from_uid) where rescheduled_from_uid is not null;
