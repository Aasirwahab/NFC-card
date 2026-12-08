import { beforeEach, describe, expect, it, vi } from 'vitest';
import DashboardPage from '@/app/(app)/dashboard/page';
import CardsPage from '@/app/(app)/cards/page';
import { verifyCardTap } from '@/lib/ops/verify';
import {
  getBusinessProfile,
  getEvent,
  getProfile,
  getSessionForRep,
  getSetupProgress,
  listEvents,
  listFollowups,
  listPlaybookProblems,
  listSessions,
} from '@/lib/db/rep';

const from = vi.hoisted(() => vi.fn());
const listCardLeads = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db/service', () => ({ serviceClient: () => ({ from }) }));
vi.mock('@/lib/db/server', () => ({ requireRep: async () => ({ userId: 'rep' }) }));
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/auth/staff', () => ({ getStaff: async () => null }));
vi.mock('@/lib/db/card-leads', () => ({ listCardLeads }));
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
    ['session', () => getSessionForRep('rep', 'session')],
    ['profile', () => getProfile('rep')],
    ['business profile', () => getBusinessProfile('rep')],
    ['follow-ups', () => listFollowups('rep')],
  ] as const)('throws when loading %s fails', async (_label, load) => {
    from.mockImplementation(() => builder(failed));
    await expect(load()).rejects.toThrow('database unavailable');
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
