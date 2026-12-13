import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  remove: vi.fn(),
  live: vi.fn(),
  budget: vi.fn(),
  rpc: vi.fn(),
  kick: vi.fn(),
  disabled: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', async (orig) => ({
  ...(await orig<typeof import('next/server')>()),
  after: (fn: () => unknown) => void fn(),
}));
vi.mock('@/lib/auth/approval', () => ({ repMayUseApp: async () => true }));
vi.mock('@/lib/db/server', () => ({ getRep: async () => ({ userId: 'u1', email: 'a@b.co' }) }));
vi.mock('@/lib/enrich/person/deps', () => ({ removeLeadProfile: mocks.remove }));
vi.mock('@/lib/db/rep', () => ({ liveRepSession: mocks.live }));
vi.mock('@/lib/db/service', () => ({ serviceClient: () => ({ rpc: mocks.rpc }) }));
vi.mock('@/lib/security/budget', () => ({ spendDailyBudget: mocks.budget }));
vi.mock('@/lib/security/origin', () => ({ sameOrigin: () => true }));
vi.mock('@/lib/jobs/kick', () => ({ kickWorkers: mocks.kick }));
vi.mock('@/lib/ai/models', () => ({ enrichmentDisabled: mocks.disabled }));

import { DELETE } from '@/app/api/sessions/[id]/profile/route';

const ID = '11111111-1111-4111-8111-111111111111';
const call = () =>
  DELETE(
    new Request(`http://localhost/api/sessions/${ID}/profile`, {
      method: 'DELETE',
      headers: { origin: 'http://localhost' },
    }),
    { params: Promise.resolve({ id: ID }) },
  );

const ready = { details_completed_at: '2026-12-01T00:00:00Z', custom_problems: 'Slow quotes' };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.remove.mockResolvedValue(true);
  mocks.live.mockResolvedValue(ready);
  mocks.budget.mockResolvedValue(null);
  mocks.rpc.mockResolvedValue({ data: {}, error: null });
  mocks.kick.mockResolvedValue({});
  mocks.disabled.mockReturnValue(false);
});

describe('DELETE /api/sessions/[id]/profile', () => {
  it('removes the facts and re-queues the pitch', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, requeued: true });
    expect(mocks.remove).toHaveBeenCalledWith('u1', ID);
    expect(mocks.rpc).toHaveBeenCalledWith('requeue_enrichment', {
      p_session_id: ID,
      p_user_id: 'u1',
      p_guidance: null,
    });
    expect(mocks.kick).toHaveBeenCalled();
  });

  it('is 404 for a lead that is not the rep’s, and re-queues nothing', async () => {
    mocks.remove.mockResolvedValue(false);
    expect((await call()).status).toBe(404);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('still removes when the pitch cannot be re-queued (budget, no model, rpc error)', async () => {
    mocks.budget.mockResolvedValue(new Response(null, { status: 429 }));
    expect(await (await call()).json()).toEqual({ ok: true, requeued: false });
    mocks.budget.mockResolvedValue(null);
    mocks.disabled.mockReturnValue(true);
    expect(await (await call()).json()).toEqual({ ok: true, requeued: false });
    mocks.disabled.mockReturnValue(false);
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    expect(await (await call()).json()).toEqual({ ok: true, requeued: false });
    expect(mocks.remove).toHaveBeenCalledTimes(3);
  });
});
