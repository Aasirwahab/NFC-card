import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  getEvent: vi.fn(),
  listEvents: vi.fn(),
  getProfile: vi.fn(),
  listEventCountSessions: vi.fn(),
}));
vi.mock('@/lib/db/rep', () => db);
vi.mock('@/lib/db/server', () => ({ requireRep: async () => ({ userId: 'rep' }) }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));

import EventDetailPage from '@/app/(app)/events/[id]/results/page';
import { DotNumber } from '@/app/(app)/events/event-detail';
import {
  chartWindow,
  eventFunnel,
  funnelNotes,
  hourlyMet,
  type FunnelSession,
} from '@/lib/rep/event-detail';
import { cardServesPage, pageAvailability } from '@/lib/domain/render-state';
import { filledSteps, leadProgress } from '@/lib/rep/lead-progress';

const verified = {
  status: 'active',
  written_at: '2026-12-10T08:00:00Z',
  verified_at: '2026-12-10T08:30:00Z',
  screen_issued_at: null,
  prospect_details_removed: false,
};

function lead(overrides: Partial<FunnelSession> = {}): FunnelSession {
  return {
    card_id: 'card',
    cards: verified,
    details_completed_at: '2026-12-10T09:00:00Z',
    problems: ['pricing'],
    custom_problems: null,
    rep_pitch: null,
    enrichment_status: 'completed',
    details_revision: 1,
    pitch_approved_revision: 1,
    first_viewed_at: null,
    bookings: [],
    ...overrides,
  };
}

const unverifiedSticker = { ...verified, status: 'available', verified_at: null };

/** What each lead's own bar says, summed: the funnel must equal this. */
function fromBars(sessions: FunnelSession[], review: boolean) {
  const sums = [0, 0, 0, 0];
  for (const s of sessions) {
    const steps = leadProgress({
      registered_at: '2026-12-10T09:00:00Z',
      card_id: s.card_id,
      card_ok: s.cards ? cardServesPage(s.cards) : false,
      availability: pageAvailability(s, review),
      enrichment_status: s.enrichment_status,
      enrichment_completed_at: null,
      rep_pitch: s.rep_pitch ?? null,
      rep_pitch_edited_at: null,
      pitch_approved_at: null,
      pitch_approved_revision: s.pitch_approved_revision,
      details_revision: s.details_revision,
      first_viewed_at: s.first_viewed_at,
      booking: s.bookings.some(({ status }) => status === 'confirmed' || status === 'rescheduled')
        ? { created_at: null }
        : null,
    });
    steps.forEach((step, index) => {
      if (step.reached) sums[index]!++;
    });
    expect(filledSteps(steps)).toBeGreaterThan(0);
  }
  return sums;
}

describe('event funnel', () => {
  const sessions: FunnelSession[] = [
    lead(),
    lead({ first_viewed_at: '2026-12-10T10:00:00Z' }),
    lead({
      first_viewed_at: '2026-12-10T10:00:00Z',
      bookings: [{ status: 'confirmed' }],
    }),
    lead({ bookings: [{ status: 'cancelled' }] }),
    lead({ cards: unverifiedSticker }),
    lead({ cards: { ...verified, prospect_details_removed: true } }),
    lead({ details_completed_at: null }),
    lead({ enrichment_status: 'processing' }),
    lead({ enrichment_status: 'processing', rep_pitch: 'My own words' }),
    lead({ card_id: null, cards: null }),
  ];

  it.each([false, true])('agrees with every lead bar (review before live: %s)', (review) => {
    const funnel = eventFunnel(sessions, review);
    expect([funnel.met, funnel.live, funnel.viewed, funnel.booked]).toEqual(
      fromBars(sessions, review),
    );
  });

  it('counts people by the bar rules, with zero shown as 0', () => {
    expect(eventFunnel([], false)).toMatchObject({ met: 0, live: 0, viewed: 0, booked: 0 });
    const funnel = eventFunnel(sessions, false);
    // live: 1, 2, 3, 4, own words (9); not: unverified sticker, removed, no details, processing
    expect(funnel).toMatchObject({ met: 10, live: 5, viewed: 2, booked: 1, cardFree: 1 });
  });

  it('holds a page for review until the rep approves it, unless they wrote their own note', () => {
    const waiting = [
      lead({ pitch_approved_revision: null }),
      lead({ pitch_approved_revision: null, rep_pitch: 'Mine' }),
    ];
    expect(eventFunnel(waiting, false)).toMatchObject({ live: 2, held: 0 });
    expect(eventFunnel(waiting, true)).toMatchObject({ live: 1, held: 1 });
  });

  it('does not count an unverified sticker as page live or held', () => {
    expect(
      eventFunnel([lead({ cards: unverifiedSticker, pitch_approved_revision: null })], true),
    ).toMatchObject({ met: 1, live: 0, held: 0 });
  });

  it('writes footnotes only for what is true', () => {
    expect(funnelNotes({ cardFree: 0, held: 0 })).toEqual([]);
    expect(funnelNotes({ cardFree: 1, held: 0 })).toEqual(['1 card-free lead has no page yet.']);
    expect(funnelNotes({ cardFree: 3, held: 2 })).toEqual([
      '3 card-free leads have no page yet.',
      '2 pages are held for your review.',
    ]);
  });
});

describe('by hour', () => {
  // 08:30 and 09:10 in Dubai (UTC+4) are 04:30 and 05:10 UTC; 21:00 UTC is 01:00 next day there.
  const times = ['2026-12-10T04:30:00Z', '2026-12-10T05:10:00Z', '2026-12-10T21:00:00Z'];

  it('buckets in the rep timezone', () => {
    const hourly = hourlyMet(times, 'Asia/Dubai');
    expect(hourly[8]).toBe(1);
    expect(hourly[9]).toBe(1);
    expect(hourly[1]).toBe(1);
    expect(hourly[4]).toBe(0);
    expect(hourlyMet(times, 'UTC')[4]).toBe(1);
  });

  it('keeps only the rep-local day when asked', () => {
    const hourly = hourlyMet(times, 'Asia/Dubai', '2026-12-10');
    expect(hourly.reduce((a, b) => a + b, 0)).toBe(2);
    expect(hourly[1]).toBe(0);
  });

  it('falls back to UTC for an invalid timezone', () => {
    expect(hourlyMet(times, 'Not/AZone')[4]).toBe(1);
  });

  it('draws first hour to now, at least six wide', () => {
    const hourly = Array<number>(24).fill(0);
    hourly[9] = 1;
    hourly[13] = 2;
    expect(chartWindow(hourly, 16)).toEqual({ from: 9, to: 16 });
    expect(chartWindow(hourly, null)).toEqual({ from: 9, to: 14 });
    expect(chartWindow(Array<number>(24).fill(0), null)).toBeNull();
    expect(chartWindow(Array<number>(24).fill(0), 10)).toEqual({ from: 10, to: 15 });
  });
});

describe('dot number', () => {
  it('pads to two digits and keeps the number as text', () => {
    const html = renderToStaticMarkup(<DotNumber value={8} />);
    expect(html).toContain('aria-label="8"');
    expect(html).toContain('viewBox="0 0 7 5"');
    expect(renderToStaticMarkup(<DotNumber value={120} />)).toContain('viewBox="0 0 11 5"');
  });
});

describe('event detail page', () => {
  const id = 'd0593ee1-abce-40b2-98df-5a789d1dc5d8';
  const now = new Date('2026-12-10T12:00:00Z');

  function render(eventDate: string | null, sessions: unknown[], others: unknown[] = []) {
    const event = { id, name: 'Fleet Summit', event_date: eventDate };
    db.getEvent.mockResolvedValue(event);
    db.listEvents.mockResolvedValue([event, ...others]);
    db.getProfile.mockResolvedValue({ timezone: 'Asia/Dubai', review_before_live: false });
    db.listEventCountSessions.mockResolvedValue(sessions);
    return EventDetailPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) });
  }
  const row = (registered_at: string, overrides: Partial<FunnelSession> = {}) => ({
    ...lead(overrides),
    id: crypto.randomUUID(),
    event_id: id,
    registered_at,
    followup_outcome: null,
    has_rep_pitch: false,
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    return () => vi.useRealTimers();
  });

  it('shows LIVE for the active event, the date for any other', async () => {
    const live = renderToStaticMarkup(await render('2026-12-10', []));
    expect(live).toContain('Live');
    expect(live).toContain('01 Today · People met');
    expect(live).not.toContain('10 Dec 2026');

    const past = renderToStaticMarkup(await render('2026-11-01', []));
    expect(past).not.toContain('Event live');
    expect(past).toContain('1 Nov 2026');
    expect(past).toContain('01 People met');
  });

  it('counts today in the rep timezone and labels the hours', async () => {
    const html = renderToStaticMarkup(
      await render('2026-12-10', [
        row('2026-12-10T05:30:00Z'),
        row('2026-12-10T06:10:00Z', { first_viewed_at: '2026-12-10T07:00:00Z' }),
        row('2026-12-08T06:10:00Z'),
      ]),
    );
    // Dubai: 09:30 and 10:10 today, now 16:00; the third lead is from another day.
    expect(html).toContain('aria-label="2"');
    expect(html).toContain('By hour · 09:00 to 16:00');
    expect(html).toContain('09:00, 1 met; 10:00, 1 met');
    expect(html).toContain('Now');
    expect(html).toContain('>3</span><span class="_label_');
  });

  it('hides to-fix at zero and links it to the needs-you filter otherwise', async () => {
    const calm = renderToStaticMarkup(await render('2026-12-10', [row('2026-12-10T05:30:00Z')]));
    expect(calm).not.toContain('to fix');
    const busy = renderToStaticMarkup(
      await render('2026-12-10', [row('2026-12-10T05:30:00Z', { problems: [] })]),
    );
    expect(busy).toContain('1 to fix');
    expect(busy).toContain(`href="/people?event=${id}&amp;filter=needs-you"`);
  });

  it('links to the leads and the CSV export of this event', async () => {
    const html = renderToStaticMarkup(await render('2026-12-10', []));
    expect(html).toContain(`href="/people?event=${id}"`);
    expect(html).toContain(`href="/api/events/${id}/export"`);
    expect(html).toContain('0</span>');
  });
});
