import { describe, expect, it } from 'vitest';
import { formatLondon, upcomingBookings } from '@/lib/booking/upcoming';

const now = new Date('2026-12-08T09:00:00Z');
const row = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  session_id: null as string | null,
  prospect_name: id,
  prospect_email: `${id}@x.co`,
  starts_at: '2026-12-08T14:30:00Z' as string | null,
  status: 'confirmed',
  ...over,
});
const none = { ownEmails: new Set<string>(), seeAllUnlinked: false };

describe('upcomingBookings', () => {
  it('keeps linked bookings, drops past, cancelled and undated ones, soonest first', () => {
    const rows = [
      row('late', { session_id: 's1', starts_at: '2026-12-09T10:00:00Z' }),
      row('soon', { session_id: 's2' }),
      row('past', { session_id: 's3', starts_at: '2026-12-08T08:00:00Z' }),
      row('gone', { session_id: 's4', status: 'cancelled' }),
      row('nodate', { session_id: 's5', starts_at: null }),
    ];
    expect(upcomingBookings(rows, now, none).map((b) => b.id)).toEqual(['soon', 'late']);
  });

  it('shows an unlinked booking only to the rep whose lead email matches, or to staff', () => {
    const rows = [row('ann'), row('bob')];
    const own = { ownEmails: new Set(['ann@x.co']), seeAllUnlinked: false };
    expect(upcomingBookings(rows, now, own).map((b) => b.id)).toEqual(['ann']);
    expect(upcomingBookings(rows, now, none)).toEqual([]);
    expect(upcomingBookings(rows, now, { ...none, seeAllUnlinked: true })).toHaveLength(2);
  });
});

describe('formatLondon', () => {
  it('uses UK time in winter and summer', () => {
    expect(formatLondon('2026-12-08T14:30:00Z')).toContain('14:30');
    expect(formatLondon('2026-07-01T12:30:00Z')).toContain('13:30');
  });
});
