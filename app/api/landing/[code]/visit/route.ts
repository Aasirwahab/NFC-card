import { json } from '@/lib/api';
import {
  contactToken,
  contactTokenHash,
  noStore,
  prospectContactAccess,
} from '@/lib/landing/contact';

/**
 * POST /api/landing/[code]/visit: the card page calls this once it is open in a browser.
 *
 * The first browser to open a physical card's page gets a private HttpOnly token, scoped
 * to this card's API path; only its hash is stored. "Remove my details" accepts it as
 * proof, so a prospect who never filled in anything can still remove the record the rep
 * made about them. Later browsers get nothing, and the rep's own devices never reach here
 * (prospectContactAccess refuses them). Answers are the same whether or not a token was
 * issued: the token is never in the body.
 */
export const dynamic = 'force-dynamic';

const YEAR = 60 * 60 * 24 * 365; // the record is kept 12 months (privacy page)

export async function POST(_request: Request, context: { params: Promise<{ code: string }> }) {
  const access = await prospectContactAccess((await context.params).code, false);
  if (access instanceof Response) return access;
  const { resolved, cookieStore, db } = access;
  // A Phone Card has its own screen cookie as proof.
  if (resolved.screenQr || contactTokenHash(cookieStore.get('prospect_visit')?.value)) {
    return json({ ok: true }, noStore);
  }

  const token = contactToken();
  const { data, error } = await db
    .from('sessions')
    .update({ prospect_visit_token_hash: contactTokenHash(token) })
    .eq('id', resolved.session.id)
    .eq('user_id', resolved.session.user_id)
    .eq('status', 'active')
    .is('prospect_visit_token_hash', null)
    .select('id')
    .maybeSingle();
  if (!error && data) {
    cookieStore.set('prospect_visit', token, {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: `/api/landing/${resolved.code}`,
      maxAge: YEAR,
    });
  }
  return json({ ok: true }, noStore);
}
