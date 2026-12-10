import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { Board } from '@/app/(app)/dashboard/board';
import { LeadAttention } from '@/app/(app)/lead-attention';
import type { BoardSession, EventSummary } from '@/lib/db/rep';

const useState = vi.hoisted(() => vi.fn());
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useState,
}));

const now = new Date('2026-12-08T12:00:00Z');
const incomplete: BoardSession = {
  id: 'missing',
  event_id: 'event',
  event_sequence_number: 1,
  colour_tag: 'orange',
  prospect_name: 'Missing Details',
  prospect_company: null,
  registered_at: now.toISOString(),
  details_completed_at: null,
  enrichment_status: 'pending',
  first_viewed_at: null,
  linkedin_url: null,
  prospect_email: null,
  prospect_submitted_email: null,
  prospect_phone: null,
  prospect_submitted_phone: null,
  cards: null,
  problems: [],
  custom_problems: null,
  has_open_reply: false,
  last_reply_at: null,
  last_viewed_at: null,
  memorable_info: null,
  details_revision: 1,
  pitch_approved_revision: null,
  has_rep_pitch: false,
  bookings: [],
};

function boardMarkup(
  sessions: BoardSession[],
  eventId?: string,
  timezone = 'UTC',
  reviewBeforeLive = true,
  events: EventSummary[] = [],
  search = '',
  openDetails = false,
) {
  useState.mockImplementation((initial: string | boolean) => [
    typeof initial === 'string' ? search : openDetails,
    () => {},
  ]);
  return renderToStaticMarkup(
    <Board
      sessions={sessions}
      events={events}
      eventId={eventId}
      timezone={timezone}
      reviewBeforeLive={reviewBeforeLive}
      now={now}
    />,
  );
}

it('puts booked leads and recent activity above Needs you, including earlier events', () => {
  const complete = {
    ...incomplete,
    cards: { code: 'STRS0001' },
    problems: ['Delivery'],
    details_completed_at: now.toISOString(),
  };
  const html = boardMarkup(
    [
      incomplete,
      { ...complete, id: 'review', enrichment_status: 'completed' },
      { ...complete, id: 'failed', enrichment_status: 'failed' },
      { ...complete, id: 'reply', has_open_reply: true, last_reply_at: '2026-12-08T05:00:00Z' },
      {
        ...complete,
        id: 'viewed',
        event_id: 'older',
        last_viewed_at: '2026-12-08T11:00:00Z',
        prospect_phone: '+447700900123',
      },
      { ...complete, id: 'waiting', enrichment_status: 'completed', pitch_approved_revision: 1 },
      { ...complete, id: 'booked', bookings: [{ status: 'confirmed' }] },
      { ...complete, id: 'saved', cards: null, enrichment_status: 'failed' },
    ],
    undefined,
    'UTC',
    true,
    [
      {
        id: 'event',
        name: 'STRESS Expo 2',
        event_date: '2026-12-08',
        location: null,
        target_cards: null,
        next_card_sequence: 10,
      },
      {
        id: 'older',
        name: 'STRESS Expo 1',
        event_date: '2026-12-07',
        location: null,
        target_cards: null,
        next_card_sequence: 2,
      },
    ],
  );
  expect(html).toMatch(
    /Call now.*sessions\/booked\/edit.*sessions\/viewed\/edit.*tel:\+447700900123.*wa.me\/447700900123.*sessions\/reply\/edit.*Needs you.*sessions\/missing\/edit.*sessions\/review\/edit.*sessions\/failed\/edit.*Waiting on them.*sessions\/waiting\/edit.*Saved.*sessions\/saved\/edit/,
  );
  expect(html).not.toContain('Lead filters');
});

it('renders only the five newest of 300 rows before expansion', () => {
  const html = boardMarkup(
    Array.from({ length: 300 }, (_, i) => ({
      ...incomplete,
      id: `lead-${i}`,
      prospect_name: i === 299 ? 'A'.repeat(120) : null,
      registered_at: new Date(now.getTime() + i * 1000).toISOString(),
    })),
  );
  expect(html.match(/<article/g)).toHaveLength(5);
  expect(html).toMatch(/lead-299.*lead-298.*lead-297.*lead-296.*lead-295/);
  expect(html).toContain('A'.repeat(120));
  expect(html).toContain('Met 12:04 · Unsorted');
  expect(html).toContain('Show all (300)');
  const expanded = boardMarkup(
    Array.from({ length: 6 }, (_, i) => ({ ...incomplete, id: `item-${i}` })),
    undefined,
    'UTC',
    true,
    [],
    '',
    true,
  );
  expect(expanded.match(/<article/g)).toHaveLength(6);
  expect(expanded).toContain('aria-expanded="true"');
  expect(expanded).toContain('Show fewer');
});

it('handles an empty list and a single row without expansion', () => {
  expect(boardMarkup([])).not.toContain('<article');
  expect(boardMarkup([])).toContain('Today · 0 people met');
  expect(boardMarkup([])).not.toContain('By hour');
  const html = boardMarkup([incomplete]);
  expect(html.match(/<article/g)).toHaveLength(1);
  expect(html).not.toContain('Show all (');
});

it('archives earlier events with their own counts and searches across event scopes', () => {
  const events = [
    { id: 'current', name: 'Current Expo', event_date: '2026-12-08' },
    { id: 'older', name: 'Earlier Expo', event_date: '2026-12-02' },
    { id: 'first', name: 'First Expo', event_date: '2026-11-02' },
  ].map((event) => ({ ...event, location: null, target_cards: null, next_card_sequence: 1 }));
  const rows = [
    { ...incomplete, id: 'current', event_id: 'current', prospect_name: 'Current lead' },
    {
      ...incomplete,
      id: 'older',
      event_id: 'older',
      prospect_name: 'Earlier lead',
      prospect_company: 'Northstar',
    },
    {
      ...incomplete,
      id: 'first',
      event_id: 'first',
      prospect_name: 'First lead',
      prospect_company: 'Northstar',
      registered_at: '2026-11-02T10:00:00Z',
    },
  ];
  const collapsed = boardMarkup(rows, undefined, 'UTC', true, events);
  expect(collapsed).toMatch(
    /<details[^>]+><summary[^>]+><bdi>Earlier events<\/bdi><span[^>]+>2<\/span>/,
  );
  expect(collapsed).not.toContain('Earlier lead');

  const expanded = boardMarkup(rows, undefined, 'UTC', true, events, '', true);
  expect(expanded).toMatch(
    /Earlier events.*Earlier Expo<\/bdi><span[^>]+>1<\/span>.*Earlier lead.*First Expo<\/bdi><span[^>]+>1<\/span>.*First lead/,
  );

  const searched = boardMarkup(rows, 'current', 'UTC', true, events, ' NORTHSTAR ');
  expect(searched).toMatch(/Search results · 2.*Earlier lead.*First lead/);
  expect(searched).not.toMatch(/Needs you|Earlier events|Current lead/);
  expect(boardMarkup(rows, 'current', 'UTC', true, events, 'absent')).toContain(
    'No leads match your search.',
  );
});

it('clamps negative attention counts before displaying the badge and breakdown', () => {
  const html = renderToStaticMarkup(
    <LeadAttention counts={{ review: -1, missing: 2, safe: -3, booked: 0 }} />,
  );
  expect(html).toContain('2 to fix</span>');
  expect(html).toContain('2 missing conversations');
  expect(html).not.toContain('review note');
  expect(html).not.toContain('safe note');
});

it('names the chart once and includes the current hour even without leads that hour', () => {
  const html = boardMarkup([{ ...incomplete, registered_at: '2026-12-08T10:15:00Z' }]);
  expect(html).toMatch(
    /<figcaption[^>]*>By hour<span class="sr-only">\. 10:00, 1 met\. Now 12:00<\/span><\/figcaption>/,
  );
  expect(html).toMatch(/<svg[^>]*viewBox="0 0 144 40"[^>]*aria-hidden="true"/);
  expect(html).toMatch(/data-current="true"><circle[^>]*cx="75"[^>]*r="2\.4"/);
  expect(html).toMatch(/aria-hidden="true"><span[^>]*style="--hour-position:52\.083[^"]+%">Now/);
});

it.each([
  ['Etc/GMT+12', '00', 3, '2.083'],
  ['Pacific/Midway', '01', 9, '6.25'],
  ['Pacific/Noumea', '23', 141, '97.916'],
])('positions the clamped Now label for %s at %s:00', (timezone, hour, x, percent) => {
  const html = boardMarkup([incomplete], undefined, timezone);
  expect(html).toContain(`Now ${hour}:00</span>`);
  expect(html).toMatch(new RegExp(`data-current="true"><circle[^>]*cx="${x}"`));
  expect(html).toContain(`style="--hour-position:${percent}`);
});

it('falls back to UTC for dates and hours when the stored timezone is invalid', () => {
  expect(boardMarkup([incomplete], undefined, 'Invalid/Zone')).toBe(boardMarkup([incomplete]));
});

it('renders Call first and uses the same validated rep or submitted phone for WhatsApp', () => {
  const html = boardMarkup([
    {
      ...incomplete,
      prospect_name: 'Rep Phone',
      prospect_phone: '+44\u00a020 7946 0958',
      prospect_submitted_phone: '+1 202 555 0100',
    },
    {
      ...incomplete,
      id: 'submitted',
      prospect_name: 'Submitted Phone',
      prospect_phone: 'invalid',
      prospect_submitted_phone: '+1 202 555 0147',
    },
    {
      ...incomplete,
      id: 'invalid',
      prospect_phone: 'ext 12',
      prospect_submitted_phone: '123456',
    },
  ]);
  expect(html).toMatch(
    /href="tel:\+442079460958" aria-label="Call Rep Phone".*href="https:\/\/wa.me\/442079460958" aria-label="WhatsApp Rep Phone"/,
  );
  expect(html).toMatch(
    /href="tel:\+12025550147" aria-label="Call Submitted Phone".*href="https:\/\/wa.me\/12025550147" aria-label="WhatsApp Submitted Phone"/,
  );
  expect(html).not.toContain('aria-label="Call Missing Details"');
  expect(html).not.toContain('aria-label="WhatsApp Missing Details"');
});

it('searches conversation, private note, chosen problems and event across the board', () => {
  const lead = {
    ...incomplete,
    prospect_name: null,
    problems: ['Container demurrage'],
    custom_problems: 'Customs delays',
    memorable_info: 'Renewal next month',
  };
  const events = [
    {
      id: 'event',
      name: 'Shipping Expo',
      location: null,
      event_date: null,
      target_cards: null,
      next_card_sequence: 2,
    },
  ];
  for (const query of ['customs DELAYS', 'renewal', 'demurrage', 'shipping expo']) {
    expect(boardMarkup([lead], undefined, 'UTC', true, events, query)).toContain(
      'Container demurrage',
    );
  }
});
