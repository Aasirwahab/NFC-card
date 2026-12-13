import 'server-only';
import { serviceClient } from '@/lib/db/service';
import { personEnrichOn } from './flag';
import { profileUrl } from '@/lib/lookup/linkedin';
import { formatPersonFacts } from './format';
import { isSafeProfileUrl } from './match';
import { factsSchema, type PersonFacts } from './types';

export { formatPersonFacts };

/** The lead's link in the form we store and cache: canonical and lower case. */
export function canonicalProfileUrl(raw: string | null | undefined): string | null {
  const url = raw ? profileUrl(raw.trim()) : null;
  const lower = url ? url.toLowerCase() : null;
  return lower && isSafeProfileUrl(lower) ? lower : null;
}

/**
 * The facts to show for a lead, or null. Only a matched ("done") lookup of the lead's
 * CURRENT link, and never for a lead pending removal. Callers must already have proved the
 * session belongs to the signed-in rep (or is being read by the server for that rep's own
 * pitch); this reads with the service role.
 */
export async function loadLeadFacts(
  sessionId: string,
): Promise<{ facts: PersonFacts; fetchedAt: string | null } | null> {
  if (!personEnrichOn()) return null;
  const db = serviceClient();
  const [{ data: row, error }, { data: session, error: sError }] = await Promise.all([
    db
      .from('lead_profile')
      .select('url, status, facts, fetched_at')
      .eq('session_id', sessionId)
      .maybeSingle(),
    db
      .from('sessions')
      .select('linkedin_url, status, erasure_requested_at')
      .eq('id', sessionId)
      .maybeSingle(),
  ]);
  if (error || sError) throw new Error(`lead profile read failed: ${(error ?? sError)?.code}`);
  if (!row || !session || row.status !== 'done') return null;
  if (session.status !== 'active' || session.erasure_requested_at) return null;
  if (canonicalProfileUrl(session.linkedin_url) !== row.url) return null;
  const parsed = factsSchema.safeParse(row.facts);
  return parsed.success ? { facts: parsed.data, fetchedAt: row.fetched_at } : null;
}

/**
 * The professional facts for a lead, as short sentences for the pitch plan
 * (Brief.personFacts). Empty when the feature is off, nothing matched, or the rep removed it.
 */
export async function personFactsFor(sessionId: string): Promise<string[]> {
  const found = await loadLeadFacts(sessionId);
  return found ? formatPersonFacts(found.facts) : [];
}
