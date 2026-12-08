import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import DashboardPage from '@/app/(app)/dashboard/page';
import CardsPage from '@/app/(app)/cards/page';
import EventsPage from '@/app/(app)/events/page';
import EventResultsPage from '@/app/(app)/events/[id]/results/page';
import { verifyCardTap } from '@/lib/ops/verify';
import {
  getBusinessProfile,
  getEvent,
  getProfile,
  getSessionForRep,
  getSetupProgress,
  listEvents,
  listEventCountSessions,
  listFollowups,
  listPlaybookProblems,
  listSessions,
} from '@/lib/db/rep';
import { eventResults } from '@/lib/domain/event-results';
import styles from '@/app/(app)/signal.module.css';

const from = vi.hoisted(() => vi.fn());
const listCardLeads = vi.hoisted(() => vi.fn());
const resultsForEvent = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db/service', () => ({ serviceClient: () => ({ from }) }));
vi.mock('@/lib/db/server', () => ({ requireRep: async () => ({ userId: 'rep' }) }));
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/auth/staff', () => ({ getStaff: async () => null }));
vi.mock('@/lib/db/card-leads', () => ({ listCardLeads }));
vi.mock('@/lib/db/results', () => ({ resultsForEvent }));
vi.mock('@/lib/ops/audit', () => ({ audit: async () => undefined }));

const failed = { data: null, error: { message: 'database unavailable' } };
const empty = { data: null, count: 0, error: null };

function builder(result: { data: unknown; error: { message: string } | null }) {
  const chain: Record<string, unknown> = {};
  for (const method of [
    'select',
    'update',
    'eq',
    'not',
    'neq',
    'is',
    'order',
    'range',
    'limit',
    'returns',
  ]) {
    chain[method] = () => chain;
  }
  chain.maybeSingle = () => Promise.resolve(result);
  chain.throwOnError = async () => {
    if (result.error) throw new Error(result.error.message);
    return result;
  };
  chain.then = (resolve: (value: typeof result) => unknown) =>
    Promise.resolve(result).then(resolve);
  return chain;
}

beforeEach(() => {
  from.mockReset().mockImplementation(() => builder(empty));
  listCardLeads.mockReset().mockResolvedValue([]);
});

describe('rep reads', () => {
  it.each([
    ['events', () => listEvents('rep')],
    ['playbook problems', () => listPlaybookProblems('rep')],
    ['event', () => getEvent('rep', 'event')],
    ['sessions', () => listSessions('rep')],
    ['event count sessions', () => listEventCountSessions('rep')],
    ['session', () => getSessionForRep('rep', 'session')],
    ['profile', () => getProfile('rep')],
    ['business profile', () => getBusinessProfile('rep')],
    ['follow-ups', () => listFollowups('rep')],
  ] as const)('throws when loading %s fails', async (_label, load) => {
    from.mockImplementation(() => builder(failed));
    await expect(load()).rejects.toThrow('database unavailable');
  });

  it('reads event count sessions beyond the first page with the same scope', async () => {
    const fullPage = Array.from({ length: 500 }, (_, i) => ({
      id: String(i + 1),
      rep_pitch: ' ',
    }));
    const first = builder({ data: fullPage, error: null });
    const second = builder({ data: [{ id: '501', rep_pitch: 'My note' }], error: null });
    first.eq = vi.fn(() => first);
    second.eq = vi.fn(() => second);
    second.gt = vi.fn(() => second);
    from.mockReturnValueOnce(first).mockReturnValueOnce(second);

    const sessions = await listEventCountSessions('rep', 'event');
    expect(sessions).toHaveLength(501);
    expect(sessions[0]).toMatchObject({ id: '1', has_rep_pitch: false });
    expect(sessions[500]).toMatchObject({ id: '501', has_rep_pitch: true });
    expect(second.gt).toHaveBeenCalledWith('id', '500');
    for (const query of [first, second]) {
      expect(query.eq).toHaveBeenCalledWith('user_id', 'rep');
      expect(query.eq).toHaveBeenCalledWith('event_id', 'event');
      expect(query.eq).toHaveBeenCalledWith('status', 'active');
    }
  });

  it('renders the styled Needs You link on both event routes with an invalid rep timezone', async () => {
    const id = 'd0593ee1-abce-40b2-98df-5a789d1dc5d8';
    const event = { id, name: 'Conference', event_date: '2026-12-08' };
    const session = {
      event_id: id,
      details_completed_at: null,
      enrichment_status: 'pending',
      bookings: [],
    };
    from.mockImplementation((table) => {
      const data =
        table === 'events'
          ? [event]
          : table === 'profiles'
            ? { timezone: 'Invalid/Zone' }
            : [session];
      return builder({ data, error: null });
    });
    resultsForEvent.mockResolvedValueOnce({
      event,
      results: eventResults({ sessions: [], events: [], bookings: [], ratings: [] }),
    });

    const pages = await Promise.all([
      EventsPage(),
      EventResultsPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }),
    ]);
    for (const page of pages) {
      const html = renderToStaticMarkup(page);
      expect(html).toContain(
        `class="${styles.toFix}" href="/dashboard?event=${id}&amp;filter=to-fix"`,
      );
      expect(html).toContain('1 need you');
    }
  });

  it.each(['profiles', 'business_profiles', 'playbook_entries', 'sessions'])(
    'throws on a failed %s query while loading setup progress',
    async (table) => {
      from.mockImplementation((name) => builder(name === table ? failed : empty));
      await expect(getSetupProgress('rep')).rejects.toThrow('database unavailable');
    },
  );

  /** Walks a React element tree: text nodes, and a `panel:<label>` for each PanelError. */
  function collect(node: unknown, out: string[] = []): string[] {
    if (typeof node === 'string') out.push(node);
    else if (Array.isArray(node)) node.forEach((child) => collect(child, out));
    else if (node && typeof node === 'object' && 'props' in node) {
      const { type, props } = node as {
        type: { name?: string } | string;
        props: { label?: string; children?: unknown };
      };
      if (typeof type === 'function' && type.name === 'PanelError')
        out.push(`panel:${props.label}`);
      collect(props.children, out);
    }
    return out;
  }

  const renderDashboard = () =>
    DashboardPage({ searchParams: Promise.resolve({}), params: Promise.resolve({}) });

  it.each(['sessions', 'profiles', 'business_profiles', 'playbook_entries'])(
    'lets the dashboard error boundary handle a failed core %s read',
    async (table) => {
      from.mockImplementation((name) => builder(name === table ? failed : empty));
      await expect(renderDashboard()).rejects.toThrow('database unavailable');
    },
  );

  it('degrades the dashboard, with a logged notice, when the shared-details panel fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    listCardLeads.mockRejectedValue(new Error('database unavailable'));
    const tree = await renderDashboard();
    const found = collect(tree);
    expect(found).toContain('panel:Shared details');
    expect(found).not.toContain('All caught up.');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('dashboard_panel_failed'));
    log.mockRestore();
  });

  it.each(['card_batches', 'cards'])(
    'lets the cards error boundary handle a failed %s read',
    async (table) => {
      from.mockImplementation((name) => builder(name === table ? failed : empty));
      await expect(CardsPage()).rejects.toThrow('database unavailable');
    },
  );
});

describe('staff tap verification', () => {
  it.each([
    ['verification update', [failed]],
    ['read after no update', [empty, failed]],
    ['written update', [{ data: [{ code: 'ABCDEFGH' }], error: null }, failed]],
  ] as const)('throws on a failed %s', async (_stage, results) => {
    for (const result of results) from.mockReturnValueOnce(builder(result));
    await expect(verifyCardTap('ABCDEFGH', 'staff@example.test')).rejects.toThrow(
      'database unavailable',
    );
  });
});
