import 'server-only';
import { serviceClient } from './service';

export type ProspectRemoval = {
  id: string;
  removedAt: string;
  eventName: string | null;
  /** How the prospect proved the record was theirs; first_visit is the weakest proof. */
  proof: 'first_visit' | 'answers' | 'screen';
};

const NOTICE_DAYS = 14;

/**
 * Records a prospect deleted on their own, recent first. No name or contact survives a
 * removal: only which event, when and how, so an unexpected one is visible. Scoped by owner.
 */
export async function listProspectRemovals(userId: string): Promise<ProspectRemoval[]> {
  const since = new Date(Date.now() - NOTICE_DAYS * 86_400_000).toISOString();
  const { data } = await serviceClient()
    .from('prospect_removals')
    .select('id, removed_at, proof, events(name)')
    .eq('user_id', userId)
    .gte('removed_at', since)
    .order('removed_at', { ascending: false })
    .limit(20)
    .throwOnError();
  return (data ?? []).map((row) => ({
    id: row.id,
    removedAt: row.removed_at,
    eventName: row.events?.name ?? null,
    proof: row.proof as ProspectRemoval['proof'],
  }));
}
