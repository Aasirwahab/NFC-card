import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  cardsError: null as unknown,
  oldest: null as string | null,
}));

vi.mock('@/lib/db/service', () => ({
  serviceClient: () => ({
    from: (table: string) => {
      const result = () =>
        table === 'cards'
          ? { error: state.cardsError }
          : { data: state.oldest ? [{ run_after: state.oldest }] : [], error: null };
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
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
    state.cardsError = null;
    state.oldest = null;
  });

  it('is ok with an empty or fresh queue', async () => {
    expect((await GET()).status).toBe(200);
    state.oldest = minutesAgo(2);
    const response = await GET();
    expect(response.status).toBe(200);
    expect((await response.json()).checks.queue).toBe('ok');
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
    state.cardsError = { message: 'down' };
    const response = await GET();
    const body = await response.json();
    expect(response.status).toBe(503);
    expect(body.reason).toBe('database unreachable');
  });
});
