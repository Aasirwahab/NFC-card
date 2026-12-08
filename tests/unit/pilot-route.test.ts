import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/insignar/pilot/route';

const state = vi.hoisted(() => ({ inserted: null as { id: string } | null }));
const upsert = vi.hoisted(() =>
  vi.fn(() => ({
    select: () => ({ maybeSingle: async () => ({ data: state.inserted, error: null }) }),
  })),
);
const sendEmail = vi.hoisted(() => vi.fn(async () => undefined));

const isNull = vi.hoisted(() => vi.fn(async () => ({ error: null })));
const eq = vi.hoisted(() => vi.fn(() => ({ is: isNull })));
const update = vi.hoisted(() => vi.fn(() => ({ eq })));

vi.mock('@/lib/db/service', () => ({
  serviceClient: () => ({ from: () => ({ upsert, update }) }),
}));
vi.mock('@/lib/env', () => ({ env: { STAFF_EMAILS: ['staff@insignar.test'] } }));
vi.mock('@/lib/email/mailer', () => ({ sendEmail, emailConfigured: () => true }));
vi.mock('@/lib/security/rate-limit', () => ({
  clientIp: () => '127.0.0.1',
  checkRateLimit: async () => ({ allowed: true }),
}));

const submit = () =>
  POST(
    new Request('https://x.test/api/insignar/pilot', {
      method: 'POST',
      body: JSON.stringify({ name: 'Maya', email: 'maya@calder.co', company: 'Calder' }),
    }),
  );

beforeEach(() => {
  upsert.mockClear();
  sendEmail.mockClear();
  update.mockClear();
  eq.mockClear();
  isNull.mockClear();
});

it('ignores a repeat email instead of overwriting the earlier request, and sends no alert', async () => {
  state.inserted = null;
  const res = await submit();
  expect(res.status).toBe(200);
  expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ email: 'maya@calder.co' }), {
    onConflict: 'email',
    ignoreDuplicates: true,
  });
  expect(sendEmail).not.toHaveBeenCalled();
});

it('records activity on a repeat pending request without touching approval fields', async () => {
  state.inserted = null;
  await submit();
  expect(update).toHaveBeenCalledWith({ updated_at: expect.any(String) });
  expect(eq).toHaveBeenCalledWith('email', 'maya@calder.co');
  expect(isNull).toHaveBeenCalledWith('approved_at', null);
});

it('does not touch updated_at for a brand-new request', async () => {
  state.inserted = { id: 'r2' };
  await submit();
  expect(update).not.toHaveBeenCalled();
});

it('alerts staff only for a new request', async () => {
  state.inserted = { id: 'r1' };
  expect((await submit()).status).toBe(200);
  expect(sendEmail).toHaveBeenCalled();
});
