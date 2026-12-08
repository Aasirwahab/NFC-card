import { cookies, headers } from 'next/headers';
import { fail, json } from '@/lib/api';
import { mayOpenCard } from '@/lib/cards/screen-access';
import { DbReadError, readOne } from '@/lib/db/read';
import { serviceClient } from '@/lib/db/service';
import { isUnverifiedSticker } from '@/lib/domain/render-state';
import { isValidCode, normaliseCode } from '@/lib/domain/codes';
import { contactTokenHash, prospectAnswerHash } from '@/lib/landing/contact';
import { sameOrigin } from '@/lib/security/origin';
import { checkRateLimit, clientIp } from '@/lib/security/rate-limit';

/**
 * POST /api/landing/[code]/remove: "Remove my details", from the prospect page.
 *
 * A prospect who never signed up can delete the record the rep made about them
 * without emailing anyone. It runs the same deletion a rep gets (`delete_session`):
 * the session, the chat, the booking record and the queued jobs go, and the card is
 * voided so it cannot be re-used for the same person.
 *
 * It needs proof it is the prospect's own browser, and the proof sets the scope:
 *
 *   - FULL erasure (the session and everything on it): the Phone Card screen cookie, the
 *     answers cookie of the browser that submitted details, or the first-visit cookie of
 *     the browser that first opened the card (route /visit).
 *   - REQUEST only: the request cookie of a browser that asked for a call back. It
 *     deletes that browser's own request(s) and the contact details given with them, and
 *     leaves the session alone. A request alone never grants erasure of the record.
 *
 * A full removal leaves the rep a notice with no personal data (prospect_removals, shown
 * on Today); a request removal is a session event on the lead. The answer is the same
 * whether or not anything was deleted, so this reveals nothing about which codes exist.
 * Same-origin only; limited to 5 an hour per card and IP, and 30 an hour per card.
 *
 *   200 { ok: true, removed, scope? }    403 forbidden    404 not_found    429 rate_limited
 */
export const dynamic = 'force-dynamic';

export async function POST(request: Request, context: { params: Promise<{ code: string }> }) {
  if (!sameOrigin(request)) return fail('forbidden', 403);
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
  // Knowing the code is not enough: the same proof the page uses is needed. Without it
  // nothing happens, and the answer is the same.
  const jar = await cookies();
  const hash = prospectAnswerHash(code, undefined, jar);
  let fullProof: 'screen' | 'answers' | 'first_visit' | null = null;
  if (card && session) {
    if (card.screen_issued_at)
      fullProof = (await mayOpenCard(card, code, session)) ? 'screen' : null;
    else if (hash && hash === session.prospect_answer_token_hash) fullProof = 'answers';
    else if (
      // The first browser to open the card holds this token (route /visit).
      session.prospect_visit_token_hash &&
      contactTokenHash(jar.get('prospect_visit')?.value) === session.prospect_visit_token_hash
    )
      fullProof = 'first_visit';
  }

  if (card && session && fullProof) {
    const { error } = await db.rpc('prospect_remove_session', {
      p_session_id: session.id,
      p_user_id: session.user_id,
      p_proof: fullProof,
    });
    if (error) {
      console.error(JSON.stringify({ event: 'prospect_remove_failed', error: error.message }));
      return fail('internal_error', 500);
    }
    // No personal data in the log: only that a prospect used the control, and how.
    console.error(JSON.stringify({ event: 'prospect_removed_own_record', proof: fullProof }));
    return json({ ok: true, removed: true, scope: 'session' });
  }

  // Only a request cookie: this caller's own request(s), not the session.
  const requestHash = contactTokenHash(jar.get('prospect_requests')?.value);
  if (card && session && !card.screen_issued_at && requestHash) {
    const { data, error } = await db
      .from('prospect_requests')
      .delete()
      .eq('session_id', session.id)
      .eq('requester_token_hash', requestHash)
      .select('id');
    if (error) {
      console.error(JSON.stringify({ event: 'prospect_remove_failed', error: error.message }));
      return fail('internal_error', 500);
    }
    if (data && data.length > 0) {
      jar.delete({ name: 'prospect_requests', path: `/api/landing/${code}` });
      // A cookie issued before the path was widened lives at the old, narrower path.
      jar.delete({ name: 'prospect_requests', path: `/api/landing/${code}/answers/request` });
      // The lead stays, so the rep's own history for it says what happened.
      await db.from('session_events').insert({
        session_id: session.id,
        type: 'prospect_removed_request',
      });
      console.error(JSON.stringify({ event: 'prospect_removed_own_request' }));
      return json({ ok: true, removed: true, scope: 'request' });
    }
  }

  // removed: false tells this browser only that it could not prove the record is its own,
  // so the page never claims an erasure that did not happen.
  return json({ ok: true, removed: false });
}
