import { expect, it, vi } from 'vitest';

vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/alert', () => ({ alert: vi.fn() }));

it('keeps cheap profile writes in a looser bucket than uploads and edits', async () => {
  const { LIMITS } = await import('@/lib/security/rate-limit');
  expect(LIMITS.profile).toEqual({ tokens: 30, window: '1 m' });
  expect(LIMITS.profileMinor.tokens).toBeGreaterThan(LIMITS.profile.tokens);
  expect(LIMITS.profileMinor.window).toBe(LIMITS.profile.window);
});
