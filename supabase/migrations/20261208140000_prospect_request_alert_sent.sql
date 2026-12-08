-- Rollback:
-- drop function public.queue_request_alerts(timestamptz);
-- drop index public.prospect_requests_unalerted;
-- alter table public.prospect_requests drop column alert_sent_at;
--
-- A callback request must never be lost between the notify job's last read and its
-- completion (the one-live-job rule swallows the enqueue, and the job's pass cap can
-- stop before a newer request is read). The request itself now says whether its rep
-- alert went out: the job alerts open requests with alert_sent_at null and stamps the
-- column after a successful send; queue_request_alerts (run by the minute cron)
-- re-queues any session still holding an unalerted open request.

alter table public.prospect_requests add column alert_sent_at timestamptz;

-- Nothing already alerted may be sent again. A request is alerted when a
-- request_alert_sent event exists for its consent time; anything no longer open needs
-- no alert at all.
update public.prospect_requests r
   set alert_sent_at = coalesce(
         (select min(e.occurred_at) from public.session_events e
           where e.session_id = r.session_id
             and e.type = 'request_alert_sent'
             and e.meta->>'consent_at' is not null
             and (e.meta->>'consent_at')::timestamptz = r.consent_at),
         now())
 where r.status <> 'open'
    or exists (select 1 from public.session_events e
                where e.session_id = r.session_id
                  and e.type = 'request_alert_sent'
                  and e.meta->>'consent_at' is not null
                  and (e.meta->>'consent_at')::timestamptz = r.consent_at);

create index prospect_requests_unalerted on public.prospect_requests(created_at)
  where status = 'open' and alert_sent_at is null;

-- The sweep. A request younger than two minutes is left to its own enqueue; older ones
-- are queued here, and `on conflict do nothing` makes a live job a no-op. Bounded to
-- the last three days so a rep with no usable email is not retried for ever.
create function public.queue_request_alerts(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_count int;
begin
  insert into public.jobs(type, session_id, user_id)
  select 'notify_contact', s.id, s.user_id
    from public.prospect_requests r
    join public.sessions s on s.id = r.session_id
    -- A rep with no email can never be alerted: not a retry case, so never re-queued.
    join auth.users u on u.id = s.user_id and u.email is not null
   where r.status = 'open'
     and r.alert_sent_at is null
     and r.created_at <  p_now - interval '2 minutes'
     and r.created_at >= p_now - interval '3 days'
     and s.status = 'active'
   group by s.id, s.user_id
  on conflict do nothing;

  get diagnostics v_count = row_count;
  return v_count;
end $fn$;

revoke execute on function public.queue_request_alerts(timestamptz) from public, anon, authenticated;
grant execute on function public.queue_request_alerts(timestamptz) to service_role;
