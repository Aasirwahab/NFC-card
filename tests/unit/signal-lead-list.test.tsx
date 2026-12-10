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
  openRequest: null,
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
  phoneOff = false,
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
      phoneOff={phoneOff}
      now={now}
    />,
  );
}

it('puts explicit requests first by ask time, including requests from earlier events', () => {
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
      {
        ...complete,
        id: 'reply',
        openRequest: { channel: 'call', created_at: '2026-12-08T05:00:00Z' },
      },
      {
        ...complete,
        id: 'old-ask',
        event_id: 'older',
        openRequest: { channel: 'whatsapp', created_at: '2026-12-07T17:30:00Z' },
      },
      {
        ...complete,
        id: 'email-ask',
        openRequest: { channel: 'email', created_at: '2026-12-08T08:00:00Z' },
      },
      {
        ...complete,
        id: 'text-ask',
        openRequest: { channel: 'text', created_at: '2026-12-08T07:00:00Z' },
      },
      {
        ...complete,
        id: 'viewed',
        event_id: 'older',
        first_viewed_at: '2026-12-08T11:00:00Z',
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
    /Reply now · 4.*sessions\/old-ask\/edit.*Message on WhatsApp · <time[^>]*>Yesterday 17:30.*sessions\/reply\/edit.*Asked to call · <time[^>]*>Today 05:00.*sessions\/text-ask\/edit.*Text me.*sessions\/email-ask\/edit.*Email me.*Needs you.*sessions\/missing\/edit.*sessions\/review\/edit.*sessions\/failed\/edit.*Waiting on them.*sessions\/booked\/edit.*sessions\/waiting\/edit.*Hot.*sessions\/viewed\/edit.*Saved.*sessions\/saved\/edit/,
  );
  expect(html).not.toContain('Lead filters');
});

it('renders every Reply now request and puts unknown ask times last', () => {
  const leads: BoardSession[] = Array.from({ length: 7 }, (_, i) => ({
    ...incomplete,
    id: `ask-${i}`,
    cards: { code: 'STRS0001' },
    openRequest: {
      channel: 'call',
      created_at: i === 0 ? 'invalid' : `2026-12-08T0${i}:00:00Z`,
    },
  }));
  const html = boardMarkup(leads);
  expect(html.match(/<article/g)).toHaveLength(7);
  expect(html).toMatch(/Reply now · 7.*ask-1.*ask-6.*ask-0.*Asked to call ·.*Unknown time/);
  expect(html).not.toContain('Show all');
});

it('sorts booked leads ahead of other waiting leads and labels their appointment time', () => {
  const complete = {
    ...incomplete,
    cards: { code: 'STRS0001' },
    problems: ['Delivery'],
    enrichment_status: 'completed',
    pitch_approved_revision: 1,
  };
  const html = boardMarkup([
    { ...complete, id: 'page-live' },
    {
      ...complete,
      id: 'later',
      bookings: [{ status: 'confirmed', starts_at: '2026-12-09T15:00:00Z' }],
    },
    {
      ...complete,
      id: 'booked-early',
      bookings: [{ status: 'rescheduled', starts_at: '2026-12-08T13:30:00Z' }],
    },
    {
      ...complete,
      id: 'past',
      bookings: [{ status: 'confirmed', starts_at: '2026-12-07T15:00:00Z' }],
    },
    { ...incomplete, id: 'unfinished', cards: complete.cards, bookings: [{ status: 'confirmed' }] },
  ]);
  expect(html).toMatch(
    /Needs you.*unfinished.*Needs conversation.*Waiting on them.*booked-early.*Meeting · Today 13:30.*later.*Meeting · Wed 09.12 · 15:00.*past.*Meeting · Yesterday 15:00.*page-live.*Page live/,
  );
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

it('shows an asked-to-call badge, the best time when given, and the Phone-off line', () => {
  const ask = (best_time: 'today' | null) =>
    ({
      ...incomplete,
      id: 'diego',
      prospect_name: 'Diego Alvarez',
      cards: { code: 'STRS0001' },
      openRequest: { channel: 'call', created_at: '2026-12-08T05:00:00Z', best_time },
    }) as BoardSession;
  const withTime = boardMarkup([ask('today')], undefined, 'UTC', true, [], '', false, true);
  expect(withTime).toMatch(/Asked to call · <time[^>]*>Today 05:00.*Best time: Today/);
  expect(withTime).toContain(
    'Phone is off in your channels. Diego asked for a call, so it stays here.',
  );
  const bare = boardMarkup([ask(null)]);
  expect(bare).toContain('Asked to call');
  expect(bare).not.toContain('Best time');
  expect(bare).not.toContain('Phone is off');
});
