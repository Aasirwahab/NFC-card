import 'server-only';
import { NextResponse } from 'next/server';
import { env } from '@/lib/env';
import { limitMessage, spendDailyBudget } from '@/lib/security/budget';
import { checkDailyBudget } from '@/lib/security/rate-limit';

export const ACCOUNT_LIMIT_MESSAGE =
  'Rewrites are used up for today across the app. Send the draft as it is, or write your own.';

const refuse = (message: string) =>
  NextResponse.json(
    { error: 'daily_limit', message },
    { status: 429, headers: { 'Retry-After': '3600' } },
  );

/**
 * One paid rewrite: a per-rep daily cap and an account-wide daily cap, both set by env
 * (FOLLOWUP_REFINE_DAILY_PER_REP, FOLLOWUP_REFINE_DAILY_ACCOUNT; 0 turns rewrites off).
 * Null = go ahead, else the 429 with the sentence the rep reads. If the shared store is down the
 * per-rep outage allowance still applies; the account cap then has no counter and is skipped.
 */
export async function spendRefine(userId: string): Promise<Response | null> {
  if (env.FOLLOWUP_REFINE_DAILY_PER_REP === 0) return refuse(limitMessage('followupRefine'));
  const rep = await spendDailyBudget(userId, 'followupRefine', {
    limit: env.FOLLOWUP_REFINE_DAILY_PER_REP,
  });
  if (rep) return rep;
  if (env.FOLLOWUP_REFINE_DAILY_ACCOUNT === 0) return refuse(ACCOUNT_LIMIT_MESSAGE);
  const account = await checkDailyBudget(
    'followupRefineAccount',
    'all',
    env.FOLLOWUP_REFINE_DAILY_ACCOUNT,
  );
  return account.allowed || account.degraded ? null : refuse(ACCOUNT_LIMIT_MESSAGE);
}
