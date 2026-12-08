set local lock_timeout = '5s';

-- Rollback: drop index public.prospect_requests_unalerted;

-- Build ahead of the alert cutover so the backfill holds no index-build lock.
create index prospect_requests_unalerted on public.prospect_requests(created_at)
  where status = 'open' and alert_sent_at is null;
