import 'server-only';
import { readMany } from '@/lib/db/read';
import { serviceClient } from '@/lib/db/service';
import type { LeadRow } from '@/lib/domain/leads-csv';

const COLUMNS =
  'id, card_id, event_sequence_number, colour_tag, prospect_name, prospect_company, prospect_email, prospect_phone, linkedin_url, prospect_website, problems, custom_problems, registered_at, first_viewed_at, prospect_submitted_email, prospect_submitted_phone, niche, prospect_form_answers, preferred_channel, followup_sent_at, followup_outcome, events(name)';

/**
 * The rep's live leads as export rows: active, not erased, owned by `userId`.
 * With an event id, only that event; without, every lead including those with no
 * event. A failed read throws, so the route answers 500 rather than a partial file.
 */
export async function loadLeadRows(userId: string, eventId?: string): Promise<LeadRow[]> {
  const db = serviceClient();
  let query = db
    .from('sessions')
    .select(COLUMNS)
    .eq('user_id', userId)
    .eq('status', 'active')
    .is('erasure_requested_at', null);
  if (eventId) query = query.eq('event_id', eventId);
  const sessions = readMany(
    'export sessions read',
    await query
      .order('event_sequence_number', { ascending: true })
      .order('registered_at', { ascending: true }),
  );

  const ids = sessions.map((s) => s.id);
  if (!ids.length) return [];
  const [bookings, requests] = await Promise.all([
    db.from('bookings').select('session_id').in('session_id', ids).eq('status', 'confirmed'),
    db
      .from('prospect_requests')
      .select('session_id, channel, kind, created_at')
      .in('session_id', ids)
      .in('status', ['open', 'done'])
      .order('created_at', { ascending: false }),
  ]);
  const booked = new Set(readMany('export bookings read', bookings).map((b) => b.session_id));
  // Newest first, so the first row seen per session is the latest.
  const latest = new Map<string, LeadRow['request']>();
  for (const r of readMany('export requests read', requests)) {
    if (!latest.has(r.session_id)) {
      latest.set(r.session_id, { channel: r.channel, kind: r.kind, created_at: r.created_at });
    }
  }

  return sessions.map(({ id, events, ...s }) => ({
    ...s,
    event_name: events?.name ?? null,
    booked: booked.has(id),
    request: latest.get(id) ?? null,
  }));
}
