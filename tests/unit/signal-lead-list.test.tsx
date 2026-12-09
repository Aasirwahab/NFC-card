import { Children, isValidElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { Board } from '@/app/(app)/dashboard/board';
import { LeadAttention } from '@/app/(app)/lead-attention';
import { LeadList } from '@/app/(app)/dashboard/lead-list';
import type { BoardSession } from '@/lib/db/rep';

const useState = vi.hoisted(() => vi.fn());
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useState,
}));

it('keeps search visible without leads and resets search when the board key changes', () => {
  let search: string | undefined;
  let previousKey: React.Key | null = null;
  useState.mockImplementation((initial: string) => [
    (search ??= initial),
    (next: string) => {
      search = next;
    },
  ]);
  const leads = [{ id: 'maya', searchText: 'Maya Lane', card: <p>Maya Lane</p> }];

  function render(filter: string, rows: typeof leads) {
    const board = Board({
      sessions: [],
      events: [],
      filter,
      timezone: 'UTC',
      reviewBeforeLive: false,
      now: new Date('2026-12-08T12:00:00Z'),
    });
    const list = Children.toArray(board.props.children).find(
      (child) => isValidElement(child) && child.type === LeadList,
    );
    if (!isValidElement<ComponentProps<typeof LeadList>>(list)) throw new Error('Missing LeadList');
    // Apply React's keyed remount behavior to the mocked state slot.
    if (list.key !== previousKey) search = undefined;
    previousKey = list.key;
    const tree = LeadList({ ...list.props, leads: rows });
    const input = Children.toArray(tree.props.children).find(
      (child) => isValidElement(child) && child.type === 'input',
    );
    return { html: renderToStaticMarkup(tree), input };
  }

  const { input } = render('all', leads);
  if (!isValidElement<ComponentProps<'input'>>(input)) throw new Error('Missing search input');
  input.props.onChange?.({ target: { value: 'missing' } } as React.ChangeEvent<HTMLInputElement>);

  const empty = render('all', []).html;
  expect(empty).toMatch(/<input[^>]+type="search"[^>]+value="missing"/);
  expect(empty).toContain('No leads match your search.');

  const reset = render('to-fix', leads).html;
  expect(reset).toMatch(/<input[^>]+type="search"[^>]+value=""/);
  expect(reset).toContain('Maya Lane');
});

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
  details_revision: 1,
  pitch_approved_revision: null,
  has_rep_pitch: false,
  bookings: [],
};

function boardMarkup(
  sessions: BoardSession[],
  filter?: string,
  timezone = 'UTC',
  reviewBeforeLive = true,
) {
  useState.mockImplementation((initial: string) => [initial, () => {}]);
  return renderToStaticMarkup(
    <Board
      sessions={sessions}
      events={[]}
      filter={filter}
      timezone={timezone}
      reviewBeforeLive={reviewBeforeLive}
      now={now}
    />,
  );
}

it('links to the attention filter with the breakdown below the leads heading', () => {
  const review: BoardSession = {
    ...incomplete,
    id: 'review',
    details_completed_at: now.toISOString(),
    enrichment_status: 'completed',
  };
  const html = boardMarkup([incomplete, review]);
  expect(html).toMatch(
    /All leads · 2<\/h2>.*href="\/dashboard\?event=all&amp;filter=to-fix".*2 to fix<\/span>.*1 review note, 1 missing detail/,
  );
  expect(boardMarkup([incomplete], 'to-fix')).toMatch(
    /aria-current="true"[^>]*href="\/dashboard\?event=all"[^>]*>.*1 to fix<\/span>.*1 missing detail/,
  );
  expect(boardMarkup([])).not.toContain(' to fix</span>');
});

it('uses the Safe note and Booked statuses in the breakdown when auto-publishing', () => {
  const failed: BoardSession = {
    ...incomplete,
    id: 'safe',
    details_completed_at: now.toISOString(),
    enrichment_status: 'failed',
  };
  const html = boardMarkup(
    [
      failed,
      { ...failed, id: 'booked', bookings: [{ status: 'confirmed' }] },
      { ...failed, id: 'live', enrichment_status: 'completed' },
    ],
    undefined,
    'UTC',
    false,
  );
  expect(html).toContain('2 to fix</span>');
  expect(html).toContain('1 safe note, 1 booked lead');
  expect(html).toContain('data-status="Safe note"');
  expect(html).not.toContain('review note');
});

it('clamps negative attention counts before displaying the badge and breakdown', () => {
  const html = renderToStaticMarkup(
    <LeadAttention counts={{ review: -1, missing: 2, safe: -3, booked: 0 }} />,
  );
  expect(html).toContain('2 to fix</span>');
  expect(html).toContain('2 missing details');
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
  const html = boardMarkup([], undefined, timezone);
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
      prospect_phone: '+44 20 7946 0958',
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
