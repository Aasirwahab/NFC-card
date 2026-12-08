import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  dbError: null as unknown,
  oldest: null as string | null,
  queries: 0,
  dead: 0,
  alert: vi.fn(),
  types: null as string[] | null,
}));

vi.mock('@/lib/alert', () => ({ alert: state.alert }));
const handlerState = vi.hoisted(() => ({
  handlers: { enrich: () => {}, followup: () => {} } as Record<string, () => void>,
}));
vi.mock('@/lib/jobs/handlers', () => ({
  get handlers() {
    return handlerState.handlers;
  },
}));

vi.mock('@/lib/db/service', () => ({
  serviceClient: () => ({
    from: (table: string) => {
      const result = () => {
        state.queries += 1;
        return table === 'jobs' && !state.dbError
          ? { data: state.oldest ? [{ run_after: state.oldest }] : [], error: null }
          : { data: null, error: state.dbError ?? { message: `unexpected table ${table}` } };
      };
      const chain: Record<string, unknown> = {};
      let head = false;
      chain.select = (_columns: string, options?: { head?: boolean }) => {
        head = Boolean(options?.head);
        return chain;
      };
      chain.eq = () => chain;
      chain.gte = () => {
        state.queries += 1;
        return Promise.resolve(
          state.dbError
            ? { count: null, error: state.dbError }
            : { count: state.dead, error: null },
        );
      };
      chain.in = (_column: string, values: string[]) => {
        state.types = values;
        return chain;
      };
      chain.order = () => chain;
      chain.limit = () => {
        void head;
        return Promise.resolve(result());
      };
      return chain;
    },
  }),
}));

import { GET } from '@/app/api/health/route';

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

describe('GET /api/health (T-020)', () => {
  beforeEach(() => {
    // Step past the 5-second shared answer so each test sees fresh state.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(Date.now() + 60_000));
    state.dbError = null;
    state.oldest = null;
    state.queries = 0;
    state.dead = 0;
    state.alert.mockReset();
  });

  it('is ok with a fresh queue', async () => {
    state.oldest = minutesAgo(2);
    const response = await GET();
    expect(response.status).toBe(200);
    expect((await response.json()).checks.queue).toBe('ok');
  });

  it('only counts job types that have a handler', async () => {
    await GET();
    expect(state.types).toEqual(['enrich', 'followup']);
  });

  it('is 503 with a reason when the oldest queued job is over 10 minutes old', async () => {
    state.oldest = minutesAgo(25);
    const response = await GET();
    const body = await response.json();
    expect(response.status).toBe(503);
    expect(body.checks.queue).toBe('stale');
    expect(body.reason).toMatch(/oldest queued job is 25 minutes old/);
  });

  it('alerts when the queue is stalled', async () => {
    state.oldest = minutesAgo(30);
    await GET();
    expect(state.alert).toHaveBeenCalledWith(
      'queue_stalled',
      expect.objectContaining({ source: 'health' }),
    );
  });

  it('is 503 listing the reason when jobs went dead recently, and alerts', async () => {
    state.dead = 2;
    const response = await GET();
    const body = await response.json();
    expect(response.status).toBe(503);
    expect(body.checks.deadJobs).toBe('dead');
    expect(body.reasons).toEqual(['2 job(s) went dead in the last 24 hours']);
    expect(state.alert).toHaveBeenCalledWith('job_dead', { source: 'health', deadJobs: 2 });
  });

  it('lists every reason at once', async () => {
    state.oldest = minutesAgo(25);
    state.dead = 1;
    const body = await (await GET()).json();
    expect(body.reasons).toHaveLength(2);
  });

  it('is 503 with a reason when the database is unreachable', async () => {
    state.dbError = { message: 'down' };
    const response = await GET();
    const body = await response.json();
    expect(response.status).toBe(503);
    expect(body.reason).toBe('database unreachable');
  });

  it('answers repeat callers from a 5-second cache with one query', async () => {
    await GET();
    await GET();
    // The queue query and the dead-jobs count, once for both callers.
    expect(state.queries).toBe(2);
  });

  it('reports enrichment ok when the enrich handler is registered', async () => {
    const body = await (await GET()).json();
    expect(body.checks.enrichment).toBe('ok');
  });

  it('reports enrichment degraded (still 200) when pitches are switched off', async () => {
    handlerState.handlers = { followup: () => {} };
    try {
      const response = await GET();
      expect(response.status).toBe(200);
      expect((await response.json()).checks.enrichment).toBe('degraded');
    } finally {
      handlerState.handlers = { enrich: () => {}, followup: () => {} };
    }
  });
});
