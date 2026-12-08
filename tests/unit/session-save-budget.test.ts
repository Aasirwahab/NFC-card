import { beforeEach, describe, expect, it, vi } from 'vitest';

const ID = '11111111-1111-4111-8111-111111111111';
const mocks = vi.hoisted(() => ({
  limit: vi.fn(),
  jobs: [] as unknown[],
  rpc: vi.fn(),
  kick: vi.fn(),
  disabled: false,
}));
vi.mock('@/lib/ai/models', () => ({ enrichmentDisabled: () => mocks.disabled }));
vi.mock('@/lib/auth/approval', () => ({ repMayUseApp: async () => true }));
vi.mock('@/lib/db/server', () => ({ getRep: async () => ({ userId: 'u1', email: 'a@b.co' }) }));
vi.mock('@/lib/db/service', () => ({
  serviceClient: () => ({
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        in: () => q,
        limit: async () => ({ data: mocks.jobs, error: null }),
      };
      return q;
    },
    rpc: mocks.rpc,
  }),
}));
vi.mock('next/server', async (orig) => ({
  ...(await orig<typeof import('next/server')>()),
  after: (fn: () => unknown) => void fn(),
}));
vi.mock('@/lib/jobs/kick', () => ({ kickWorkers: mocks.kick }));
vi.mock('@/lib/security/rate-limit', () => ({ checkDailyBudget: mocks.limit }));
vi.mock('@/lib/alert', () => ({ alert: vi.fn() }));

import { PATCH } from '@/app/api/sessions/[id]/route';

const save = () =>
  PATCH(
    new Request('http://localhost/api/sessions/x', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prospect_name: 'Ana' }),
    }),
    { params: Promise.resolve({ id: ID }) },
  );

beforeEach(() => {
  vi.resetAllMocks();
  mocks.jobs = [];
  mocks.disabled = false;
  mocks.rpc.mockResolvedValue({ data: { id: ID }, error: null });
  mocks.limit.mockResolvedValue({ allowed: true, degraded: false, remaining: 5, retryAfter: 0 });
});

describe('PATCH /api/sessions/[id] enrichment budget', () => {
  it('saves the 61st lead but queues no enrich job when over budget', async () => {
    mocks.limit.mockResolvedValue({
      allowed: false,
      degraded: false,
      remaining: 0,
      retryAfter: 60,
    });
    const response = await save();
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith(
      'save_session_details',
      expect.objectContaining({ p_enqueue: false }),
    );
    expect(mocks.kick).not.toHaveBeenCalled();
  });

  it('queues the job and kicks a worker while under budget', async () => {
    expect((await save()).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith(
      'save_session_details',
      expect.objectContaining({ p_enqueue: true }),
    );
    expect(mocks.kick).toHaveBeenCalled();
  });

  it('does not spend again when the session already has an enrich job', async () => {
    mocks.jobs = [{ id: 'j1' }];
    await save();
    expect(mocks.limit).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith(
      'save_session_details',
      expect.objectContaining({ p_enqueue: true }),
    );
  });

  it('saves but queues nothing, and spends no budget, when no pitch model is configured', async () => {
    mocks.disabled = true;
    expect((await save()).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith(
      'save_session_details',
      expect.objectContaining({ p_enqueue: false }),
    );
    expect(mocks.limit).not.toHaveBeenCalled();
    expect(mocks.kick).not.toHaveBeenCalled();
  });
});
