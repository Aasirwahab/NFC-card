import 'server-only';
import { Redis } from '@upstash/redis';
import { env } from '@/lib/env';

/**
 * "Has this already happened in the last N seconds?"
 *
 * Used for the 60-second same-IP view dedupe (§10.4). Separate from the rate
 * limiters because the semantics differ: a limiter refuses a request, this one
 * suppresses a side effect while the request itself proceeds normally.
 */

const redis =
  env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN
    ? new Redis({ url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN })
    : null;

/** A Redis call that has not answered in this long is treated as an outage. */
const REDIS_DEADLINE_MS = 1_500;

function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`redis did not answer in ${ms}ms`)), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

/**
 * Returns true if the caller is the first to claim `key` within `seconds`.
 *
 * Fails OPEN: with no Redis, or with Redis unreachable, every caller wins the
 * claim. For the view counter that means a refresh may be counted twice, which is
 * a slightly inflated number — strictly better than a page that fails to render
 * or a first view that goes unrecorded, since an unrecorded first view silently
 * suppresses the no-tap follow-up (§19.3).
 *
 * `failClosed: true` is for work that must not repeat (the daily retention purge, which
 * would otherwise run every minute through a Redis outage): an unreachable Redis, or a
 * production deploy with none, means "someone else has it" and the caller skips.
 */
export async function claimOnce(
  key: string,
  seconds: number,
  options: { failClosed?: boolean; timeoutMs?: number } = {},
): Promise<boolean> {
  if (!redis) return !(options.failClosed && env.VERCEL_ENV === 'production');

  try {
    const result = await withDeadline(
      redis.set(`taplead:once:${key}`, '1', { nx: true, ex: seconds }),
      options.timeoutMs ?? REDIS_DEADLINE_MS,
    );
    return result === 'OK';
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'dedupe_unavailable',
        key,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return !options.failClosed;
  }
}

/** Gives a claim back (best effort), e.g. after the work it guarded failed, so a retry can win it. */
export async function releaseOnce(key: string): Promise<void> {
  if (!redis) return;
  try {
    await withDeadline(redis.del(`taplead:once:${key}`), REDIS_DEADLINE_MS);
  } catch {
    // The claim expires on its own.
  }
}

/**
 * Re-holds a claim already won for a new length of time (best effort), e.g. to turn a short
 * "running" claim into "done for today", or into a cooldown after a failure.
 */
export async function holdOnce(key: string, seconds: number): Promise<void> {
  if (!redis) return;
  try {
    await withDeadline(redis.set(`taplead:once:${key}`, '1', { ex: seconds }), REDIS_DEADLINE_MS);
  } catch {
    // The running claim expires on its own, and the next run retries.
  }
}

/** Records "this succeeded now" under `key` for `seconds`. Best effort: never throws. */
export async function setMarker(key: string, seconds: number): Promise<void> {
  if (!redis) return;
  try {
    await withDeadline(
      redis.set(`taplead:marker:${key}`, new Date().toISOString(), { ex: seconds }),
      REDIS_DEADLINE_MS,
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'marker_unavailable',
        key,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

/** When `key` was last marked (ISO string), or null if never, expired or Redis is unusable. */
export async function readMarker(key: string): Promise<string | null> {
  if (!redis) return null;
  try {
    return (
      (await withDeadline(redis.get<string>(`taplead:marker:${key}`), REDIS_DEADLINE_MS)) ?? null
    );
  } catch {
    return null;
  }
}

/** Pings Redis with a short deadline: 'unconfigured' (local, CI), 'ok', or 'down' with the reason. */
export async function pingRedis(
  timeoutMs = 1_000,
): Promise<{ status: 'ok' | 'unconfigured' } | { status: 'down'; reason: string }> {
  if (!redis) return { status: 'unconfigured' };
  try {
    await withDeadline(redis.ping(), timeoutMs);
    return { status: 'ok' };
  } catch (error) {
    return { status: 'down', reason: error instanceof Error ? error.message : String(error) };
  }
}
