import { beforeEach, describe, expect, it, vi } from 'vitest';

const ID = '11111111-1111-4111-8111-111111111111';
const mocks = vi.hoisted(() => ({
  limit: vi.fn(),
  jobs: [] as unknown[],
  rpc: vi.fn(),
  kick: vi.fn(),
  disabled: false,
  session: { id: '11111111-1111-4111-8111-111111111111' } as { id: string } | null,
  nullChecks: [] as [string, unknown][],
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
        is: (column: string, value: unknown) => (mocks.nullChecks.push([column, value]), q),
        limit: async () => ({ data: mocks.jobs, error: null }),
        maybeSingle: async () => ({ data: mocks.session, error: null }),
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
import { sessionDetailsSchema } from '@/lib/schemas/sessions';

const liveJob = (revision: number) => ({
  payload_revision: revision,
  sessions: {
    ...sessionDetailsSchema.parse({ prospect_name: 'Ana' }),
    id: ID,
    details_completed_at: '2026-12-08T12:00:00Z',
    details_revision: 2,
  },
});

const save = (prospectName = 'Ana') =>
  PATCH(
    new Request('http://localhost/api/sessions/x', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prospect_name: prospectName }),
    }),
    { params: Promise.resolve({ id: ID }) },
  );

beforeEach(() => {
  vi.resetAllMocks();
  mocks.jobs = [];
  mocks.disabled = false;
  mocks.session = { id: ID };
  mocks.nullChecks = [];
  mocks.rpc.mockResolvedValue({ data: { id: ID }, error: null });
  mocks.limit.mockResolvedValue({ allowed: true, degraded: false, remaining: 5, retryAfter: 0 });
});

describe('PATCH /api/sessions/[id] enrichment budget', () => {
  it('spends no budget on a session pending removal (or not live, or not the rep’s)', async () => {
    mocks.session = null;
    expect((await save()).status).toBe(404);
    expect(mocks.nullChecks).toContainEqual(['erasure_requested_at', null]);
    expect(mocks.limit).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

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

  it('reuses a paid live job for an identical save of the same revision', async () => {
    mocks.jobs = [liveJob(2)];
    const response = await save();
    expect(await response.json()).toEqual({ session: liveJob(2).sessions });
    expect(mocks.limit).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.kick).toHaveBeenCalledOnce();
  });

  it('charges for identical details if the live job is for an older revision', async () => {
    mocks.jobs = [liveJob(1)];
    await save();
    expect(mocks.limit).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith(
      'save_session_details',
      expect.objectContaining({ p_enqueue: true }),
    );
  });

  it('gates a changed save even if a job for the current revision is live', async () => {
    mocks.jobs = [liveJob(2)];
    mocks.limit.mockResolvedValue({
      allowed: false,
      degraded: false,
      remaining: 0,
      retryAfter: 60,
    });
    expect((await save('Bea')).status).toBe(200);
    expect(mocks.limit).toHaveBeenCalledWith('enrichment', 'u1', 60);
    expect(mocks.rpc).toHaveBeenCalledWith(
      'save_session_details',
      expect.objectContaining({ p_enqueue: false }),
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
