import { expect, it, vi } from 'vitest';
import { POST } from '@/app/api/insignar/pilot/route';

const upsert = vi.hoisted(() => vi.fn(async () => ({ error: null })));

vi.mock('@/lib/db/service', () => ({ serviceClient: () => ({ from: () => ({ upsert }) }) }));
vi.mock('@/lib/env', () => ({ env: { STAFF_EMAILS: [] } }));
vi.mock('@/lib/email/mailer', () => ({ sendEmail: vi.fn() }));
vi.mock('@/lib/security/rate-limit', () => ({
  clientIp: () => '127.0.0.1',
  checkRateLimit: async () => ({ allowed: true }),
}));

it('ignores a repeat email instead of overwriting the earlier request', async () => {
  const res = await POST(
    new Request('https://x.test/api/insignar/pilot', {
      method: 'POST',
      body: JSON.stringify({ name: 'Maya', email: 'maya@calder.co', company: 'Calder' }),
    }),
  );
  expect(res.status).toBe(200);
  expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ email: 'maya@calder.co' }), {
    onConflict: 'email',
    ignoreDuplicates: true,
  });
});
