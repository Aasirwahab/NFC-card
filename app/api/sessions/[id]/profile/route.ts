import { fail, json, withRep } from '@/lib/api';
import { removeLeadProfile, requeuePitchForProfile } from '@/lib/enrich/person/deps';
import { isUuid } from '@/lib/domain/ids';
import { personEnrichOn } from '@/lib/enrich/person/flag';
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
    // Switched off: the feature does not exist (nothing was stored, nothing to remove or re-queue).
    if (!personEnrichOn() || !isUuid(id)) return fail('not_found', 404);
    if (!sameOrigin(request)) return fail('forbidden', 403);
    if (!(await removeLeadProfile(rep.userId, id))) return fail('not_found', 404);

    // Rewrites the pitch without the facts, keeping the rep's style request. Only when the
    // plan step is on (nothing else reads the facts); a failure never undoes the removal.
    const requeued = await requeuePitchForProfile(id, rep.userId);
    return json({ ok: true, requeued });
  },
);
