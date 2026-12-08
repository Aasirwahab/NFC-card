import { fail, withRep } from '@/lib/api';
import type { RepIdentity } from '@/lib/db/server';
import { checkRateLimit } from '@/lib/security/rate-limit';

export function withProfileWrite<Args extends unknown[]>(
  handler: (rep: RepIdentity, request: Request, ...args: Args) => Promise<Response>,
) {
  return withRep(async (rep, request, ...args: Args) => {
    const limit = await checkRateLimit('profile', rep.userId);
    if (!limit.allowed) {
      const response = fail('rate_limited', 429);
      response.headers.set('retry-after', String(limit.retryAfter));
      return response;
    }
    return handler(rep, request, ...args);
  });
}
