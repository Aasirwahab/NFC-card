import { NextResponse } from 'next/server';
import { alert } from '@/lib/alert';
import { env } from '@/lib/env';
import { serviceClient } from '@/lib/db/service';
import { emailConfigured } from '@/lib/email/mailer';
import { kickWorkers } from '@/lib/jobs/kick';
import {
  acquireLease,
  isHeld,
  publishIfLeased,
  readMarker,
  releaseLease,
  renewLease,
  setMarker,
} from '@/lib/security/once';
import { supabaseJobStore } from '@/lib/jobs/store';
import { bearerMatches } from '@/lib/security/bearer';

/**
 * GET /api/cron/jobs — every minute, from Vercel Cron (spec §13, §15.3).
 *
 * The safety net under the after() kick: a missed kick costs at most sixty
 * seconds. Four jobs, in order:
 *
 *   1. REAP — a job `running` with a lock older than ten minutes belongs to a
 *      worker that died. Back to queued, or dead when its attempts are spent.
 *   2. SWEEP — kick workers for anything claimable.
 *   3. SCHEDULE — queue any morning-after event emails and no-tap follow-up
 *      drafts that have come due (both idempotent; see their migrations), and
 *      once a day run the retention purge (§23).
 *   4. WATCH — more than three jobs queued for over fifteen minutes means the
 *      kick and the sweep are both failing (§24.2). Alert.
 *
 * Vercel Cron sends `Authorization: Bearer $CRON_SECRET` when that variable is
 * set, so the check below is all the configuration it needs.
 */

/** Longer than any worker can legitimately hold a job: maxDuration is 300s. */
const STALE_AFTER_SECONDS = 10 * 60;
const PURGE_OK_KEY = 'retention-purge-ok';
const PURGE_LEASE_KEY = 'retention-purge-running';
const PURGE_COOLDOWN_KEY = 'retention-purge-cooldown';
const PURGE_STALE_MS = 3 * 86_400_000;
/**
 * Sessions per purge call. A small batch keeps one database transaction short; this bounds its
 * work, not its time (each lock wait is capped by the function's lock_timeout, nothing caps the
 * total).
 */
const PURGE_BATCH = 100;
/** Calls per run: a full batch means more may be due, up to 5,000 sessions a run. */
const PURGE_MAX_CALLS = 50;

// Set explicitly: the purge loop below is bounded by it.
export const maxDuration = 300;
/** No purge call starts after this much of the run: one call, and the rest, must still fit. */
const PURGE_START_BY_MS = (maxDuration - 120) * 1000;
/** While a purge runs, its lease lasts only this long, so a killed run is retried soon. */
const PURGE_RUNNING_SECONDS = maxDuration + 60;
/** After a failed purge: not every minute all day, but well before the day is out. */
const PURGE_COOLDOWN_SECONDS = 5 * 60;

export async function GET(request: Request) {
  if (!bearerMatches(request.headers.get('authorization'), env.CRON_SECRET)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const startedAt = Date.now();
  const reaped = await supabaseJobStore.reap(STALE_AFTER_SECONDS);

  for (const job of reaped.filter((j) => j.outcome === 'dead')) {
    alert('job_dead', { jobId: job.jobId, type: job.jobType, reason: 'reaped' });
  }

  // Before the sweep, so a digest queued now is picked up by this same kick.
  const { data: digests, error: digestError } = await serviceClient().rpc('queue_event_digests');
  if (digestError) {
    console.error(
      JSON.stringify({ event: 'queue_event_digests_failed', error: digestError.message }),
    );
  }

  const { data: followups, error: followupError } =
    await serviceClient().rpc('queue_no_tap_followups');
  if (followupError) {
    console.error(
      JSON.stringify({ event: 'queue_no_tap_followups_failed', error: followupError.message }),
    );
  }

  // A callback request whose alert was never sent (it landed after the notify job's last
  // read, or past its pass cap) is queued again once it is two minutes old. Skipped with
  // email off: the job could send nothing and would be queued every minute.
  let requestAlerts: number | null = null;
  if (emailConfigured()) {
    const { data, error } = await serviceClient().rpc('queue_request_alerts');
    if (error) {
      console.error(JSON.stringify({ event: 'queue_request_alerts_failed', error: error.message }));
    } else {
      requestAlerts = data ?? 0;
    }
  }

  let purged: number | null = null;
  const kick = await kickWorkers();

  // After the kick, so a slow Redis can never delay the queue. Fails closed: with Redis
  // unreachable the purge is skipped until it is back, rather than running a database delete
  // on every minute's sweep.
  //
  // Three separate keys, none of them reset by the UTC date change except the day marker:
  // a running lease (owned by a token, so a lapsed run cannot release or extend its
  // successor's), a failure cooldown, and "done for today". The day is done only when a fresh
  // check finds nothing still due, so a session another transaction held locked is retried.
  const doneKey = `retention-purge-done:${new Date().toISOString().slice(0, 10)}`;
  const failClosed = { failClosed: true };
  const blocked = async () =>
    (await isHeld(doneKey, failClosed)) || (await isHeld(PURGE_COOLDOWN_KEY, failClosed));
  const lease = (await blocked())
    ? null
    : await acquireLease(PURGE_LEASE_KEY, PURGE_RUNNING_SECONDS);
  // Checked again now that the lease is ours: another run may have finished, or failed, between
  // the first check and the acquisition.
  if (lease && (await blocked())) {
    await releaseLease(PURGE_LEASE_KEY, lease);
  } else if (lease) {
    // Each call is its own transaction; what one deleted stays deleted.
    let error: string | null = null;
    let total = 0;
    let drained = false;
    let lost = false;
    try {
      for (let call = 0; call < PURGE_MAX_CALLS; call++) {
        if (Date.now() - startedAt > PURGE_START_BY_MS) break;
        if (!(await renewLease(PURGE_LEASE_KEY, lease, PURGE_RUNNING_SECONDS))) {
          lost = true;
          break;
        }
        const result = await serviceClient().rpc('purge_expired_sessions', {
          p_months: env.RETENTION_MONTHS,
          p_limit: PURGE_BATCH,
        });
        if (result.error) {
          error = result.error.message;
          break;
        }
        // null: another purge holds the database lock. Not "nothing due": stop, publish nothing.
        if (result.data === null) break;
        total += result.data;
        if ((result.data ?? 0) < PURGE_BATCH) {
          // A short batch is not proof: a due session can be skipped while locked.
          const due = await serviceClient().rpc('purge_backlog_exists', {
            p_months: env.RETENTION_MONTHS,
          });
          if (due.error) {
            error = due.error.message;
          } else {
            drained = due.data === false;
          }
          break;
        }
      }
    } catch (thrown) {
      error = thrown instanceof Error ? thrown.message : String(thrown);
    }
    // Whatever was decided above is published only while the lease is still ours: the flag
    // write checks the lease token in the same atomic Redis script, so a run that lost it
    // (a stalled call outliving its lease) cannot publish a marker or a cooldown.
    if (lost) {
      console.error(JSON.stringify({ event: 'retention_purge_lease_lost', sessions: total }));
    } else if (error) {
      // The database may still be finishing the call that timed out here: wait it out
      // rather than start a second purge beside it.
      await publishIfLeased(PURGE_LEASE_KEY, lease, PURGE_COOLDOWN_KEY, PURGE_COOLDOWN_SECONDS);
      await renewLease(PURGE_LEASE_KEY, lease, PURGE_COOLDOWN_SECONDS);
      console.error(JSON.stringify({ event: 'retention_purge_failed', error, sessions: total }));
      // Failing for 3 days running (no success marker in that time) is worth an email.
      const lastOk = await readMarker(PURGE_OK_KEY);
      if (!lastOk || Date.now() - new Date(lastOk).getTime() > PURGE_STALE_MS) {
        alert('retention_purge_stale', { lastSuccess: lastOk, error });
      }
    } else {
      purged = total;
      // The function returns the sessions purged; card leads and pilot requests are deleted
      // in the same call but not counted by it.
      console.log(JSON.stringify({ event: 'retention_purge', sessions: purged, drained }));
      if (drained && (await publishIfLeased(PURGE_LEASE_KEY, lease, doneKey, 26 * 3600))) {
        // Telemetry only (feeds the 3-day staleness alert): not fenced by the lease, and nothing
        // gates on it.
        await setMarker(PURGE_OK_KEY, 14 * 86_400);
      }
      await releaseLease(PURGE_LEASE_KEY, lease);
    }
  }

  if (kick.staleQueued > 3) {
    alert('queue_stalled', {
      staleQueued: kick.staleQueued,
      claimable: kick.claimable,
      running: kick.running,
    });
  }

  return NextResponse.json({
    reaped: reaped.length,
    digestsQueued: digests ?? 0,
    followupsQueued: followups ?? 0,
    requestAlertsQueued: requestAlerts,
    purged,
    dead: reaped.filter((j) => j.outcome === 'dead').length,
    ...kick,
  });
}
