import 'server-only';
import { cookies, headers } from 'next/headers';
import { after } from 'next/server';
import { fail } from '@/lib/api';
import { alert } from '@/lib/alert';
import { getStaff } from '@/lib/auth/staff';
import { resolveCode, type Resolved } from '@/lib/db/landing';
import { getRep } from '@/lib/db/server';
import { serviceClient } from '@/lib/db/service';
import { REP_DEVICE_COOKIE } from '@/lib/domain/audience';
import { CARD_LEAD_CONSENT_VERSION, type CardLead } from '@/lib/domain/card-lead';
import { isValidCode, normaliseCode } from '@/lib/domain/codes';
import { emailConfigured } from '@/lib/email/mailer';
import { kickWorkers } from '@/lib/jobs/kick';
import { checkRateLimit, clientIp, peekRateLimit } from '@/lib/security/rate-limit';

export type OwnerResolved = Extract<Resolved, { audience: 'owner' }>;

/**
 * Who may leave details on a card's portfolio. The body has already been validated, so
 * junk never spends a limiter. The visitor's own bucket (per IP) is spent first; the
 * per-card bucket only after the code is confirmed to show a portfolio, so requests
 * for the wrong code or the wrong kind of card can never lock a booth card.
 * A card with a live brief takes its details through /answers instead.
 */
export async function cardLeadAccess(raw: string): Promise<Response | { resolved: OwnerResolved }> {
  const code = normaliseCode(raw);
  const ip = clientIp(await headers());
  const miss = async () => {
    await checkRateLimit('landingMiss', ip);
    return fail('not_found', 404);
  };
  if (!isValidCode(code)) return miss();

  const [ipLimit, missesLeft] = await Promise.all([
    checkRateLimit('cardLeadIp', `ip:${ip}`),
    peekRateLimit('landingMiss', ip),
  ]);
  if (!ipLimit.allowed || !missesLeft) return fail('rate_limited', 429);

  const [rep, cookieStore] = await Promise.all([getRep(), cookies()]);
  const resolved = await resolveCode(code, rep?.userId ?? null);
  if (resolved.audience === 'unavailable') return fail('unavailable', 503);
  if (resolved.audience === 'rep') return fail('owner_preview', 403);
  if (resolved.audience !== 'owner') return miss();
  if (cookieStore.get(REP_DEVICE_COOKIE)?.value === resolved.ownerId || (rep && (await getStaff())))
    return fail('owner_preview', 403);
  if (!(await checkRateLimit('cardLeadCard', `card:${code}`)).allowed)
    return fail('rate_limited', 429);
  return { resolved };
}

/**
 * Stores the lead for the card's owner and queues their alert. Touches nothing else:
 * no session, no tap, no card status, so an unchecked sticker is never claimed.
 * Resubmitting the same email is a no-op that still reports success.
 */
export async function saveCardLead(
  resolved: OwnerResolved,
  lead: CardLead,
): Promise<'saved' | 'unavailable'> {
  const db = serviceClient();
  const row = {
    user_id: resolved.ownerId,
    card_id: resolved.cardId,
    name: lead.name,
    email: lead.email,
    phone: lead.phone,
    company: lead.company,
    note: lead.note,
    card_unverified: resolved.unverified,
    consent_version: CARD_LEAD_CONSENT_VERSION,
  };
  const { error } = await db.from('card_leads').insert(row);
  // The same email on the same card is already stored. Never overwrite it: anyone who
  // knows an address could otherwise rewrite that person's details. The visitor sees
  // success, and the owner is not alerted twice.
  if (error?.code === '23505') return 'saved';
  if (error) return 'unavailable';

  if (emailConfigured()) {
    const { error: jobError } = await db.from('jobs').insert({
      type: 'notify_card_lead',
      user_id: resolved.ownerId,
      payload: { card_id: resolved.cardId, email: lead.email },
    });
    if (jobError) {
      alert('card_lead_alert_enqueue_failed', { cardId: resolved.cardId, code: jobError.code });
    } else {
      after(async () => {
        try {
          await kickWorkers();
        } catch {
          console.error(JSON.stringify({ event: 'kick_failed', cardId: resolved.cardId }));
        }
      });
    }
  }
  return 'saved';
}
