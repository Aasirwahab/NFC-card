import { NextResponse } from 'next/server';
import { serviceClient } from '@/lib/db/service';

/**
 * GET /api/health — liveness plus a dependency check (spec §15.1).
 *
 * Used by the CI smoke step and by uptime monitoring. It reports on Redis but
 * never fails because of it: Redis fails open by design, so a Redis outage is a
 * degraded system, not a dead one (§24.3). A queue whose oldest due job has waited
 * longer than QUEUE_STALE_MINUTES is unhealthy: the kick and the cron sweep are both
 * failing, and no lead is being processed.
 */
export const dynamic = 'force-dynamic';

const QUEUE_STALE_MINUTES = 10;

export async function GET() {
  const checks: Record<string, 'ok' | 'degraded' | 'down' | 'stale'> = {};
  let reason: string | undefined;

  try {
    // The cheapest query that proves the connection and the schema both exist.
    const { error } = await serviceClient().from('cards').select('id').limit(1);
    checks.database = error ? 'down' : 'ok';
  } catch {
    checks.database = 'down';
  }
  if (checks.database === 'down') reason = 'database unreachable';

  if (checks.database === 'ok') {
    // Oldest job that is due to run (run_after, so a backed-off retry is not "stale").
    const { data, error } = await serviceClient()
      .from('jobs')
      .select('run_after')
      .eq('status', 'queued')
      .order('run_after', { ascending: true })
      .limit(1);
    const oldest = data?.[0]?.run_after;
    const ageMinutes = oldest ? (Date.now() - new Date(oldest).getTime()) / 60_000 : 0;
    checks.queue = error ? 'down' : ageMinutes > QUEUE_STALE_MINUTES ? 'stale' : 'ok';
    if (checks.queue === 'down') reason = 'queue unreadable';
    if (checks.queue === 'stale') {
      reason = `oldest queued job is ${Math.floor(ageMinutes)} minutes old (limit ${QUEUE_STALE_MINUTES})`;
    }
  }

  checks.redis =
    process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN ? 'ok' : 'degraded';

  const healthy = checks.database === 'ok' && checks.queue === 'ok';

  // TODO(T-020): alert channel
  return NextResponse.json(
    { status: healthy ? 'ok' : 'unhealthy', checks, ...(reason ? { reason } : {}) },
    { status: healthy ? 200 : 503, headers: { 'cache-control': 'no-store' } },
  );
}
