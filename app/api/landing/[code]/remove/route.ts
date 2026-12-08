import { cookies, headers } from 'next/headers';
import { fail, json } from '@/lib/api';
import { mayOpenCard } from '@/lib/cards/screen-access';
import { DbReadError, readOne } from '@/lib/db/read';
import { serviceClient } from '@/lib/db/service';
import { isUnverifiedSticker } from '@/lib/domain/render-state';
import { isValidCode, normaliseCode } from '@/lib/domain/codes';
import { contactTokenHash, prospectAnswerHash } from '@/lib/landing/contact';
import { checkRateLimit, clientIp } from '@/lib/security/rate-limit';

/**
 * POST /api/landing/[code]/remove: "Remove my details", from the prospect page.
 *
 * A prospect who never signed up can delete the record the rep made about them
 * without emailing anyone. It runs the same deletion a rep gets (`delete_session`):
 * the session, the chat, the booking record and the queued jobs go, and the card is
 * voided so it cannot be re-used for the same person.
 *
 * It needs proof it is the prospect's own browser (see below): any of the answers,
 * request or first-visit cookies. The answer is the same
 * whether or not anything was deleted, so this reveals nothing about which codes exist. Limited to 5 an hour per card and IP, and 30 an hour per card.
 *
 *   200 { ok: true }    404 not_found (malformed code)    429 rate_limited
 */
export const dynamic = 'force-dynamic';

export async function POST(_request: Request, context: { params: Promise<{ code: string }> }) {
  const code = normaliseCode((await context.params).code);
  if (!isValidCode(code)) return fail('not_found', 404);

  // Per card AND IP (one venue Wi-Fi is one IP for a room of prospects), with a per-card cap.
  const [ipLimit, cardLimit] = [
    await checkRateLimit('landingRemove', `card:${code}:ip:${clientIp(await headers())}`),
    await checkRateLimit('landingRemoveCard', `card:${code}`),
  ];
  if (!ipLimit.allowed || !cardLimit.allowed) return fail('rate_limited', 429);

  const db = serviceClient();
  // A failed read must not look like "nothing to remove": answering ok without
  // deleting would tell the prospect their details are gone when they are not.
  let card, session;
  try {
    card = readOne(
      'remove card read',
      await db
        .from('cards')
        .select('id, status, written_at, verified_at, screen_issued_at')
        .eq('code', code)
        .maybeSingle(),
    );
    session =
      card && !isUnverifiedSticker(card)
        ? readOne(
            'remove session read',
            await db
              .from('sessions')
              .select('id, user_id, prospect_answer_token_hash, prospect_visit_token_hash')
              .eq('card_id', card.id)
              .eq('status', 'active')
              .maybeSingle(),
          )
        : null;
  } catch (error) {
    if (!(error instanceof DbReadError)) throw error;
    console.error(JSON.stringify({ event: 'prospect_remove_failed', error: error.message }));
    return fail('internal_error', 500);
  }

  // A written-but-unverified sticker is the neutral page: nothing here, same answer.
  // Knowing the code is not enough: the same proof the page uses is needed. A Phone
  // Card needs its screen cookie; a physical card needs the prospect-answers cookie
  // of the browser that submitted details, the request cookie of one that asked for a call, or the
  // first-visit cookie of the browser that first opened the card. Without it nothing happens, same answer.
  const jar = await cookies();
  const hash = prospectAnswerHash(code, undefined, jar);
  let proven = false;
  if (card && session) {
    if (card.screen_issued_at) proven = await mayOpenCard(card, code, session);
    else if (hash && hash === session.prospect_answer_token_hash) proven = true;
    else if (
      // The first browser to open the card holds this token (route /visit).
      session.prospect_visit_token_hash &&
      contactTokenHash(jar.get('prospect_visit')?.value) === session.prospect_visit_token_hash
    )
      proven = true;
    else {
      // A prospect who only asked for a call back holds the request cookie, not the
      // answers one. It proves the browser if it matches a request on this card.
      const requestHash = contactTokenHash(jar.get('prospect_requests')?.value);
      if (requestHash) {
        try {
          proven = !!readOne(
            'remove request read',
            await db
              .from('prospect_requests')
              .select('id')
              .eq('session_id', session.id)
              .eq('requester_token_hash', requestHash)
              .limit(1)
              .maybeSingle(),
          );
        } catch (error) {
          if (!(error instanceof DbReadError)) throw error;
          console.error(JSON.stringify({ event: 'prospect_remove_failed', error: error.message }));
          return fail('internal_error', 500);
        }
      }
    }
  }
  if (card && session && proven) {
    const { error } = await db.rpc('delete_session', {
      p_session_id: session.id,
      p_user_id: session.user_id,
    });
    if (error) {
      console.error(JSON.stringify({ event: 'prospect_remove_failed', error: error.message }));
      return fail('internal_error', 500);
    }
    // No personal data in the log: only that a prospect used the control.
    console.error(JSON.stringify({ event: 'prospect_removed_own_record' }));
  }

  // removed: false tells this browser only that it could not prove the record is its own,
  // so the page never claims an erasure that did not happen.
  return json({ ok: true, removed: proven });
}
