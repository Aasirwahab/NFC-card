import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  rep: { userId: 'rep-1' } as { userId: string } | null,
  tables: {} as Record<string, Row[]>,
}));

// An in-memory query builder that really applies eq / is / in, so isolation is
// proven by the data returned, not by the calls made.
function builder(table: string) {
  let rows = [...(state.tables[table] ?? [])];
  const b: Record<string, unknown> = {};
  b.select = () => b;
  b.eq = (c: string, v: unknown) => ((rows = rows.filter((r) => r[c] === v)), b);
  b.is = (c: string, v: unknown) => ((rows = rows.filter((r) => (r[c] ?? null) === v)), b);
  b.in = (c: string, v: unknown[]) => ((rows = rows.filter((r) => v.includes(r[c]))), b);
  b.order = () => b;
  b.then = (resolve: (r: unknown) => unknown) =>
    Promise.resolve({ data: rows, error: null }).then(resolve);
  return b;
}
vi.mock('@/lib/db/service', () => ({ serviceClient: () => ({ from: builder }) }));
vi.mock('@/lib/auth/approval', () => ({ repMayUseApp: async () => true }));
vi.mock('@/lib/db/server', () => ({ getRep: async () => state.rep }));

import { GET } from '@/app/api/leads/export/route';

const base = {
  problems: [],
  status: 'active',
  erasure_requested_at: null,
  registered_at: '2026-12-01T00:00:00Z',
};

beforeEach(() => {
  state.rep = { userId: 'rep-1' };
  state.tables = {
    sessions: [
      { ...base, id: 's1', user_id: 'rep-1', prospect_name: 'WithEvent', events: { name: 'Expo' } },
      { ...base, id: 's2', user_id: 'rep-1', prospect_name: 'NoEvent', events: null },
      { ...base, id: 's3', user_id: 'rep-2', prospect_name: 'OtherRep', events: null },
      { ...base, id: 's4', user_id: 'rep-1', prospect_name: 'Erased', erasure_requested_at: 'x' },
      { ...base, id: 's5', user_id: 'rep-1', prospect_name: 'Voided', status: 'voided' },
    ],
    bookings: [{ session_id: 's1', status: 'confirmed' }],
    prospect_requests: [
      { session_id: 's1', status: 'open', channel: 'call', kind: 'call', created_at: 'T2' },
      { session_id: 's1', status: 'done', channel: 'email', kind: 'details', created_at: 'T1' },
    ],
  };
});

describe('GET /api/leads/export', () => {
  it('requires a signed-in rep', async () => {
    state.rep = null;
    expect((await GET(new Request('https://x.test/api/leads/export'))).status).toBe(401);
  });

  it('exports only the rep’s own live leads, with and without an event', async () => {
    const res = await GET(new Request('https://x.test/api/leads/export'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-disposition')).toMatch(
      /^attachment; filename="leads-all-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    const csv = await res.text();
    expect(csv).toContain('WithEvent');
    expect(csv).toContain('NoEvent');
    expect(csv).not.toContain('OtherRep');
    expect(csv).not.toContain('Erased');
    expect(csv).not.toContain('Voided');
    const withEvent = csv.split('\r\n').find((l) => l.includes('WithEvent'))!;
    expect(withEvent).toContain(',yes,');
    expect(withEvent).toContain('Expo');
    expect(withEvent).toContain('call call T2');
  });
});
