import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/landing/[code]/answers/request/route';

const set = vi.hoisted(() => vi.fn());

vi.mock('@/lib/auth/approval', () => ({ repMayUseApp: async () => true }));
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/landing/contact', () => ({
  contactToken: () => 'c'.repeat(64),
  contactTokenHash: (t?: string) => (t ? 'h'.repeat(64) : null),
  noStore: {},
  prospectAnswerHash: () => null,
  queueContactAlert: async () => undefined,
  prospectContactAccess: async () => ({
    resolved: { session: { id: 's1', user_id: 'u1' }, code: 'ABCDEFGH', screenQr: false },
    cookieStore: { get: () => undefined, set },
    db: {
      rpc: async () => ({
        data: { id: 'r1', kind: 'call', channel: 'text', best_time: null, status: 'open' },
        error: null,
      }),
    },
  }),
}));

beforeEach(() => set.mockReset());

it('scopes the requester cookie to the card path so /remove receives it too', async () => {
  const res = await POST(
    new Request('https://x/api/landing/ABCDEFGH/answers/request', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'details',
        channel: 'text',
        contact: '07712345678',
        consent: true,
      }),
    }),
    { params: Promise.resolve({ code: 'ABCDEFGH' }) },
  );
  expect(res.status).toBe(200);
  expect(set).toHaveBeenCalledWith(
    'prospect_requests',
    expect.any(String),
    expect.objectContaining({ path: '/api/landing/ABCDEFGH', httpOnly: true }),
  );
});
