import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  dbError: null as unknown,
  oldest: null as string | null,
  queries: 0,
  types: null as string[] | null,
}));

vi.mock('@/lib/jobs/handlers', () => ({ handlers: { enrich: () => {}, followup: () => {} } }));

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
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.in = (_column: string, values: string[]) => {
        state.types = values;
        return chain;
      };
      chain.order = () => chain;
      chain.limit = () => Promise.resolve(result());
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
    expect(state.queries).toBe(1);
  });
});
