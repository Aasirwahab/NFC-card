import { after } from 'next/server';
import { z } from 'zod';
import { fail, json, readJson, withRep } from '@/lib/api';
import { enrichmentDisabled } from '@/lib/ai/models';
import { spendDailyBudget } from '@/lib/security/budget';
import { kickWorkers } from '@/lib/jobs/kick';
import { serviceClient } from '@/lib/db/service';
import { failedOnlyOnLinks, grandfatherLinks, sessionDetailsSchema } from '@/lib/schemas/sessions';
import { isUuid } from '@/lib/domain/ids';

/**
 * PATCH /api/sessions/[id] — add or edit details (spec §15.2).
 *
 * Transitions pending -> queued AND enqueues the enrichment job, in ONE
 * transaction inside save_session_details (§13). A job can never exist for a
 * session that was rolled back, and a saved session can never fail to enqueue.
 *
 * Editing an already-enriched session re-queues it: the lifecycle explicitly
 * allows edit -> regenerate (§10.2). There is no "locked after save".
 */
export const PATCH = withRep(async (rep, request, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;

  const body = await readJson(request);
  const parsed = sessionDetailsSchema.safeParse(body);
  let details = parsed.success ? parsed.data : null;
  const db = serviceClient();
  if (!parsed.success) {
    // A row saved under older rules may hold a LinkedIn link or website that fails today's: an
    // unchanged value is let through so it cannot block an unrelated edit. This rep's own row only.
    if (failedOnlyOnLinks(parsed.error.issues) && z.string().uuid().safeParse(id).success) {
      const { data: row, error: rowError } = await db
        .from('sessions')
        .select('linkedin_url, prospect_website')
        .eq('id', id)
        .eq('user_id', rep.userId)
        .maybeSingle();
      if (rowError) throw new Error(`session lookup failed: ${rowError.message}`);
      details = grandfatherLinks(body, row);
    }
    if (!details) {
      return fail('invalid_request', 400, {
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
  }

  // A malformed id must not spend the budget.
  if (!z.string().uuid().safeParse(id).success) return fail('invalid_request', 400);

  // Saving a lead always succeeds. The enrichment budget gates only the job: over
  // budget, the details are saved and the page falls back to the template pitch.
  // A job already queued or running has paid; a new pitch after an edit pays again.
  // With no pitch model (production on the mock) no worker would ever claim an enrich job, so
  // none is queued: the details are saved and the page shows the template pitch at once.
  const { data: existing, error: existingError } = await db
    .from('jobs')
    .select('id')
    .eq('session_id', id)
    .eq('type', 'enrich')
    .in('status', ['queued', 'running'])
    .limit(1);
  if (existingError) throw new Error(`enrich job lookup failed: ${existingError.message}`);
  const enqueue =
    !enrichmentDisabled() &&
    (existing.length > 0 || (await spendDailyBudget(rep.userId, 'enrichment')) === null);

  const { data: session, error } = await db.rpc('save_session_details', {
    p_session_id: id,
    p_user_id: rep.userId,
    p_details: details,
    p_enqueue: enqueue,
  });

  if (error) {
    if ((error.message ?? '').includes('session_not_found')) {
      // Also covers a voided session and another rep's session: the RPC scopes
      // by user_id, so there is nothing to distinguish for the caller.
      return fail('session_not_found', 404);
    }
    throw new Error(`save_session_details failed: ${error.message}`);
  }

  // The fast path (§13): start a worker once the response has gone back to the
  // rep, so the save never waits on it. The minute-by-minute cron is the safety
  // net if this is missed — a missed kick costs at most sixty seconds.
  if (!enqueue) return json({ session });

  after(async () => {
    try {
      await kickWorkers();
    } catch (error) {
      console.error(
        JSON.stringify({
          event: 'kick_failed',
          sessionId: id,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  });

  return json({ session });
});

/**
 * DELETE /api/sessions/[id] — remove a lead completely (spec §23, Phase 7).
 *
 * For "please delete my data" and for a rep removing a lead. The session and
 * everything hanging off it are deleted, bookings included; the card is voided,
 * because it may be in someone's pocket and must never show a second person's
 * page. Irreversible; the UI confirms first.
 */
export const DELETE = withRep(
  async (rep, _request, context: { params: Promise<{ id: string }> }) => {
    const { id } = await context.params;
    if (!isUuid(id)) return fail('not_found', 404);
    const { data, error } = await serviceClient().rpc('delete_session', {
      p_session_id: id,
      p_user_id: rep.userId,
    });
    if (error) throw new Error(`delete_session failed: ${error.message}`);
    if (!data) return fail('session_not_found', 404);
    return json({ ok: true });
  },
);
