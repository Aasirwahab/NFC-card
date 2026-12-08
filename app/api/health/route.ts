import { NextResponse } from 'next/server';
import { serviceClient } from '@/lib/db/service';
import { handlers } from '@/lib/jobs/handlers';

/**
 * GET /api/health — liveness plus a dependency check (spec §15.1).
 *
 * Used by the CI smoke step and by uptime monitoring. It reports on Redis but
 * never fails because of it: Redis fails open by design, so a Redis outage is a
 * degraded system, not a dead one (§24.3). A queue whose oldest due job has waited
 * longer than QUEUE_STALE_MINUTES is unhealthy: the kick and the cron sweep are both
 * failing, and no lead is being processed. `checks.enrichment` is degraded (still 200)
 * when pitches are switched off, so a deploy with no pitch model is visible to monitoring.
 */
export const dynamic = 'force-dynamic';

const QUEUE_STALE_MINUTES = 10;

// Anonymous callers share one answer for a few seconds, so health is not a cheap DB hammer.
const CACHE_MS = 5_000;
let cached: { at: number; body: object; status: number } | null = null;

export async function GET() {
  if (cached && Date.now() - cached.at < CACHE_MS) {
    return NextResponse.json(cached.body, {
      status: cached.status,
      headers: { 'cache-control': 'no-store' },
    });
  }
  const checks: Record<string, 'ok' | 'degraded' | 'down' | 'stale'> = {};
  let reason: string | undefined;

  try {
    // One query proves the connection, the schema and the queue: the oldest job that
    // is due to run (run_after, so a backed-off retry is not "stale").
    const { data, error } = await serviceClient()
      .from('jobs')
      .select('run_after')
      .eq('status', 'queued')
      // A job type with no handler here is never run by this app, so it cannot be "stale".
      .in('type', Object.keys(handlers))
      .order('run_after', { ascending: true })
      .limit(1);
    if (error) throw error;
    checks.database = 'ok';
    const oldest = data?.[0]?.run_after;
    const ageMinutes = oldest ? (Date.now() - new Date(oldest).getTime()) / 60_000 : 0;
    checks.queue = ageMinutes > QUEUE_STALE_MINUTES ? 'stale' : 'ok';
    if (checks.queue === 'stale') {
      reason = `oldest queued job is ${Math.floor(ageMinutes)} minutes old (limit ${QUEUE_STALE_MINUTES})`;
    }
  } catch {
    checks.database = 'down';
    reason = 'database unreachable';
  }

  checks.redis =
    process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN ? 'ok' : 'degraded';

  // No enrich handler means no pitch is ever written (production on the mock model): the
  // app still works, with the template pitch, but that is a degraded product.
  checks.enrichment = 'enrich' in handlers ? 'ok' : 'degraded';

  const healthy = checks.database === 'ok' && checks.queue === 'ok';
  const body = { status: healthy ? 'ok' : 'unhealthy', checks, ...(reason ? { reason } : {}) };
  const status = healthy ? 200 : 503;
  cached = { at: Date.now(), body, status };

  // TODO(T-020): alert channel
  return NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });
}
