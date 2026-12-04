import 'server-only';
import { upcomingBookings, type UpcomingBooking } from '@/lib/booking/upcoming';
import { readMany } from './read';
import { serviceClient } from './service';

const COLUMNS = 'id, session_id, prospect_name, prospect_email, starts_at, status';

/** Upcoming Cal.com bookings for a rep: linked to their sessions, or matching their leads' email. */
export async function listUpcomingBookings(
  userId: string,
  seeAllUnlinked = false,
): Promise<UpcomingBooking[]> {
  const db = serviceClient();
  const now = new Date();
  const since = now.toISOString();

  const [linked, unlinked, sessions, leads] = await Promise.all([
    db
      .from('bookings')
      .select(`${COLUMNS}, sessions!inner(user_id)`)
      .eq('sessions.user_id', userId)
      .eq('status', 'confirmed')
      .gte('starts_at', since)
      .limit(100),
    db
      .from('bookings')
      .select(COLUMNS)
      .is('session_id', null)
      .eq('status', 'confirmed')
      .gte('starts_at', since)
      .limit(100),
    db
      .from('sessions')
      .select('prospect_email, prospect_submitted_email')
      .eq('user_id', userId)
      .limit(1000),
    db.from('card_leads').select('email').eq('user_id', userId).limit(1000),
  ]);

  const ownEmails = new Set<string>();
  for (const s of readMany('booking session emails', sessions))
    for (const e of [s.prospect_email, s.prospect_submitted_email])
      if (e) ownEmails.add(e.toLowerCase());
  for (const l of readMany('booking lead emails', leads)) ownEmails.add(l.email.toLowerCase());

  return upcomingBookings(
    [...readMany('linked bookings', linked), ...readMany('unlinked bookings', unlinked)],
    now,
    { ownEmails, seeAllUnlinked },
  );
}
