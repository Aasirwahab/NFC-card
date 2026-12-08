import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/landing/[code]/answers/request/route';

const set = vi.hoisted(() => vi.fn());
const jar = vi.hoisted(() => ({ requests: undefined as string | undefined }));
const spend = vi.hoisted(() => vi.fn(async () => null));
const rpc = vi.hoisted(() =>
  vi.fn(async () => ({
    data: { id: 'r1', kind: 'details', channel: 'text', best_time: null, status: 'open' },
    error: null,
  })),
);

vi.mock('@/lib/auth/approval', () => ({ repMayUseApp: async () => true }));
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/landing/contact', () => ({
  contactToken: () => 'c'.repeat(64),
  contactTokenHash: (t?: string) => (t ? 'h'.repeat(64) : null),
  noStore: {},
  prospectAnswerHash: () => null,
  queueContactAlert: async () => undefined,
  spendContactBucket: spend,
  prospectContactAccess: async () => ({
    resolved: {
      session: { id: 's1', user_id: 'u1' },
      rep: { timezone: 'Europe/London' },
      code: 'ABCDEFGH',
      screenQr: false,
    },
    cookieStore: {
      get: (k: string) =>
        k === 'prospect_requests' && jar.requests ? { value: jar.requests } : undefined,
      set,
    },
    db: { rpc },
  }),
}));

beforeEach(() => {
  set.mockReset();
  jar.requests = undefined;
  spend.mockClear();
  rpc.mockClear();
});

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

const post = (body: unknown, contentType = 'application/json', acceptLanguage = 'en') =>
  POST(
    new Request('https://x/api/landing/ABCDEFGH/answers/request', {
      method: 'POST',
      headers: { 'content-type': contentType, 'accept-language': acceptLanguage },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ code: 'ABCDEFGH' }) },
  );

it('does not spend the card quota on a post that fails validation', async () => {
  expect((await post({ kind: 'nonsense' })).status).toBe(400);
  expect((await post({}, 'text/plain')).status).toBe(400);
  expect(spend).not.toHaveBeenCalled();
});

it('saves the visitor’s regional number in E.164 for the selected channel', async () => {
  const body = { kind: 'details', channel: 'whatsapp', contact: '050 123 4567', consent: true };
  expect((await post(body, 'application/json', 'ar-AE, en;q=0.8')).status).toBe(200);
  expect(rpc).toHaveBeenCalledWith(
    'replace_prospect_request',
    expect.objectContaining({ p_channel: 'whatsapp', p_contact_value: '+971501234567' }),
  );
});

it('spends it for a valid post, and answers 429 when the quota is gone', async () => {
  const valid = { kind: 'details', channel: 'text', contact: '07712345678', consent: true };
  expect((await post(valid)).status).toBe(200);
  expect(spend).toHaveBeenCalledWith('ABCDEFGH');
  spend.mockResolvedValueOnce(
    new Response(JSON.stringify({ error: 'rate_limited' }), { status: 429 }) as never,
  );
  expect((await post(valid)).status).toBe(429);
});

it('reissues a request cookie seen from the old narrow path at the card path', async () => {
  jar.requests = 'd'.repeat(64);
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
    'd'.repeat(64),
    expect.objectContaining({ path: '/api/landing/ABCDEFGH', maxAge: 60 * 60 * 24 * 30 }),
  );
});
