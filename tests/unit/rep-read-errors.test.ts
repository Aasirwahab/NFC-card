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

  it('lets the dashboard error boundary handle a failed shared-details read', async () => {
    listCardLeads.mockRejectedValue(new Error('database unavailable'));
    await expect(
      DashboardPage({ searchParams: Promise.resolve({}), params: Promise.resolve({}) }),
    ).rejects.toThrow('database unavailable');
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
