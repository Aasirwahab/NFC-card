import 'server-only';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import { env } from '@/lib/env';

/**
 * Per-IP rate limits (spec §22.2).
 *
 * Codes are not secrets, but they are the only thing protecting a prospect's
 * details — hence the 8-character length AND these limits. The 404 limiter is the
 * one that matters: it is what makes walking the code space impractical.
 *
 * FAILS OPEN, DELIBERATELY (§24.3: "Redis down -> normal page; limits fail open,
 * logged"). The one page that must never fail is `/c/[code]`, and refusing to
 * render it because a cache is unreachable would trade a small abuse risk for the
 * exact failure this product cannot have — a prospect tapping a card and getting
 * an error.
 */

const redis =
  env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN
    ? new Redis({ url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN })
    : null;

/** The §22.2 table, as code. */
const LIMITS = {
  /** GET /c/[code] */
  landing: { tokens: 30, window: '1 m' },
  /** GET /c/[code]/scan, before the browser loads the landing page. */
  screenScan: { tokens: 30, window: '1 m' },
  /** GET /c/[code] that resolves to nothing. Tighter, because this is enumeration. */
  landingMiss: { tokens: 10, window: '1 m' },
  /** POST /api/chat */
  chat: { tokens: 10, window: '1 m' },
  /** POST /api/landing/[code]/email */
  landingEmail: { tokens: 3, window: '1 h' },
  /** Public contact and request operations, keyed independently by IP and card. */
  prospectAnswers: { tokens: 30, window: '1 m' },
  /** Contact or request submissions can send an alert. */
  prospectContact: { tokens: 5, window: '1 h' },
  /** POST /api/landing/[code]/share: one visitor's submissions, spent only on a valid body. */
  cardLeadIp: { tokens: 5, window: '1 h' },
  /** The same route per card, spent only once the card is confirmed to show a portfolio. */
  cardLeadCard: { tokens: 30, window: '1 h' },
  /** Rep-side lookups (company site, LinkedIn candidates): each one is a paid search call. */
  lookup: { tokens: 30, window: '10 m' },
  /** Photographing a business card: its own budget, so lookups as you type never block a scan. */
  cardScan: { tokens: 20, window: '10 m' },
  /** GET /api/landing/[code]/status — polled every 3s by the crafting state. */
  landingStatus: { tokens: 60, window: '1 m' },
  /** POST /api/landing/[code]/remove: a prospect deleting their own record. */
  landingRemove: { tokens: 5, window: '1 h' },
  /** The early access form on the home page. */
  earlyAccess: { tokens: 5, window: '1 h' },
} as const satisfies Record<string, { tokens: number; window: `${number} ${'m' | 'h' | 's'}` }>;

export type LimitName = keyof typeof LIMITS;

const limiters = new Map<LimitName, Ratelimit>();

function limiter(name: LimitName): Ratelimit | null {
  if (!redis) return null;

  let existing = limiters.get(name);
  if (!existing) {
    const { tokens, window } = LIMITS[name];
    existing = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(tokens, window),
      prefix: `taplead:rl:${name}`,
      analytics: false,
    });
    limiters.set(name, existing);
  }
  return existing;
}

export type RateLimitResult = {
  allowed: boolean;
  /** True when the limiter could not run at all, so the request was let through. */
  degraded: boolean;
  remaining: number;
  /** Seconds until the caller may retry. Only meaningful when `allowed` is false. */
  retryAfter: number;
};

const ALLOWED_DEGRADED: RateLimitResult = {
  allowed: true,
  degraded: true,
  remaining: Number.POSITIVE_INFINITY,
  retryAfter: 0,
};

export async function checkRateLimit(name: LimitName, key: string): Promise<RateLimitResult> {
  const instance = limiter(name);

  if (!instance) {
    // No Redis configured. Expected locally and in CI; alertable in production.
    return ALLOWED_DEGRADED;
  }

  try {
    const { success, remaining, reset } = await instance.limit(key);
    return {
      allowed: success,
      degraded: false,
      remaining,
      retryAfter: Math.max(0, Math.ceil((reset - Date.now()) / 1000)),
    };
  } catch (error) {
    // §24.3: a Redis outage must not take the landing page with it.
    console.error(
      JSON.stringify({
        event: 'rate_limit_unavailable',
        limit: name,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return ALLOWED_DEGRADED;
  }
}

const dailyLimiters = new Map<string, Ratelimit>();

/**
 * A per-key allowance that resets at midnight UTC (fixed one-day windows are
 * aligned to the Unix epoch). Used for the per-user paid-work budgets in
 * `budget.ts`. Fails open exactly like checkRateLimit; `degraded` tells the
 * caller so it can raise an alert.
 */
export async function checkDailyBudget(
  name: string,
  key: string,
  tokens: number,
): Promise<RateLimitResult> {
  if (!redis) return ALLOWED_DEGRADED;

  const id = `${name}:${tokens}`;
  let instance = dailyLimiters.get(id);
  if (!instance) {
    instance = new Ratelimit({
      redis,
      limiter: Ratelimit.fixedWindow(tokens, '1 d'),
      prefix: `taplead:budget:${name}`,
      analytics: false,
    });
    dailyLimiters.set(id, instance);
  }

  try {
    const { success, remaining, reset } = await instance.limit(key);
    return {
      allowed: success,
      degraded: false,
      remaining,
      retryAfter: Math.max(0, Math.ceil((reset - Date.now()) / 1000)),
    };
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'rate_limit_unavailable',
        limit: name,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return ALLOWED_DEGRADED;
  }
}

/**
 * Whether `key` still has budget on a limiter, WITHOUT spending any of it.
 *
 * The miss limiter is spent by misses and read by every request: an IP that has
 * burned through its misses is refused for real codes too, so walking the code
 * space stops yielding hits instead of merely being counted. Fails open, like
 * checkRateLimit.
 */
export async function peekRateLimit(name: LimitName, key: string): Promise<boolean> {
  const instance = limiter(name);
  if (!instance) return true;

  try {
    const { remaining } = await instance.getRemaining(key);
    return remaining > 0;
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'rate_limit_unavailable',
        limit: name,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return true;
  }
}

/**
 * The caller's IP, from the proxy headers Vercel sets.
 *
 * These headers are attacker-controlled anywhere they are not set by a trusted
 * proxy, so this is a rate-limiting key and nothing more. Nothing is authorised
 * on the basis of it.
 */
export function clientIp(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for');
  const first = forwarded?.split(',')[0]?.trim();
  return first || headers.get('x-real-ip') || 'unknown';
}

/**
 * Chat strike counters (prompt-injection lockout). A strike is a pre-filter hit, a model
 * `injection` outcome or a prompt-leak replacement. Fixed counters with an expiry, kept
 * apart from the sliding-window limiters. Both fail open like the limiters: with Redis
 * down every count reads 0 and the other guardrail layers still apply.
 */
const STRIKE_PREFIX = 'taplead:chat:strike:';

export async function readStrikes(key: string): Promise<number> {
  if (!redis) return 0;
  try {
    return Number((await redis.get<number>(`${STRIKE_PREFIX}${key}`)) ?? 0) || 0;
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'chat_strikes_unavailable',
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return 0;
  }
}

/** Adds a strike and returns the new count (0 when the counter is unavailable). */
export async function addStrike(key: string, ttlSeconds: number): Promise<number> {
  if (!redis) return 0;
  try {
    const redisKey = `${STRIKE_PREFIX}${key}`;
    // One round trip: a key can never be left without an expiry.
    const [count] = await redis
      .multi()
      .incr(redisKey)
      .expire(redisKey, ttlSeconds, 'NX')
      .exec<[number, number]>();
    return count;
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'chat_strikes_unavailable',
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return 0;
  }
}
