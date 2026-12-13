import { after } from 'next/server';
import { fail, json, withRep } from '@/lib/api';
import { enrichmentDisabled } from '@/lib/ai/models';
import { liveRepSession } from '@/lib/db/rep';
import { serviceClient } from '@/lib/db/service';
import { removeLeadProfile } from '@/lib/enrich/person/deps';
import { hasConversation } from '@/lib/domain/pitch';
import { isUuid } from '@/lib/domain/ids';
import { kickWorkers } from '@/lib/jobs/kick';
import { spendDailyBudget } from '@/lib/security/budget';
import { sameOrigin } from '@/lib/security/origin';

/**
 * DELETE /api/sessions/[id]/profile — "Not them? Remove" (T-068). Drops the LinkedIn facts for
 * this lead, stops the same link being looked up again, and re-queues the pitch (the same
 * requeue_enrichment the retry button uses) so it is rewritten without them. Owner only.
 * The removal is what matters: if the pitch cannot be re-queued (no model, no details yet,
 * daily budget) the facts are still gone and the response says `requeued: false`.
 */
export const DELETE = withRep(
  async (rep, request, context: { params: Promise<{ id: string }> }) => {
    const { id } = await context.params;
    if (!isUuid(id)) return fail('not_found', 404);
    if (!sameOrigin(request)) return fail('forbidden', 403);
    if (!(await removeLeadProfile(rep.userId, id))) return fail('not_found', 404);

    let requeued = false;
    try {
      const live = enrichmentDisabled() ? null : await liveRepSession(rep.userId, id);
      if (
        live?.details_completed_at &&
        hasConversation(live) &&
        (await spendDailyBudget(rep.userId, 'enrichment')) === null
      ) {
        const { error } = await serviceClient().rpc('requeue_enrichment', {
          p_session_id: id,
          p_user_id: rep.userId,
          p_guidance: null,
        });
        if (error) throw new Error(error.message);
        requeued = true;
        after(async () => {
          await kickWorkers().catch(() => {});
        });
      }
    } catch (error) {
      console.error(
        JSON.stringify({
          event: 'profile_remove_requeue_failed',
          sessionId: id,
          reason: error instanceof Error ? error.message : 'unknown',
        }),
      );
    }
    return json({ ok: true, requeued });
  },
);
