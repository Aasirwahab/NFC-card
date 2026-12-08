import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/landing/[code]/visit/route';

const state = vi.hoisted(() => ({
  jar: {} as Record<string, string>,
  set: vi.fn(),
  claimed: false,
  screenQr: false,
  update: vi.fn(),
}));

vi.mock('@/lib/auth/approval', () => ({ repMayUseApp: async () => true }));
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/landing/contact', () => ({
  contactToken: () => 'c'.repeat(64),
  contactTokenHash: (t?: string) => (t && /^[a-f0-9]{64}$/.test(t) ? 'h'.repeat(64) : null),
  noStore: {},
  prospectContactAccess: async () => ({
    resolved: {
      session: { id: 's1', user_id: 'u1' },
      code: 'ABCDEFGH',
      screenQr: state.screenQr,
    },
    cookieStore: {
      get: (k: string) => (k in state.jar ? { value: state.jar[k] } : undefined),
      set: state.set,
    },
    db: {
      from: () => {
        const q = {
          update: (values: unknown) => (state.update(values), q),
          eq: () => q,
          is: () => q,
          select: () => q,
          maybeSingle: async () => ({ data: state.claimed ? null : { id: 's1' }, error: null }),
        };
        return q;
      },
    },
  }),
}));

const call = () =>
  POST(new Request('https://x/api/landing/ABCDEFGH/visit', { method: 'POST' }), {
    params: Promise.resolve({ code: 'ABCDEFGH' }),
  });

beforeEach(() => {
  state.jar = {};
  state.claimed = false;
  state.screenQr = false;
  state.set.mockReset();
  state.update.mockReset();
});

it('gives the first browser a private cookie scoped to the card, storing only its hash', async () => {
  expect((await call()).status).toBe(200);
  expect(state.update).toHaveBeenCalledWith({ prospect_visit_token_hash: 'h'.repeat(64) });
  expect(state.set).toHaveBeenCalledWith(
    'prospect_visit',
    'c'.repeat(64),
    expect.objectContaining({
      httpOnly: true,
      secure: true,
      path: '/api/landing/ABCDEFGH',
      maxAge: 60 * 60 * 24 * 365,
    }),
  );
});

it('gives nothing to a later browser once the first has claimed the card', async () => {
  state.claimed = true;
  await call();
  expect(state.set).not.toHaveBeenCalled();
});

it('does nothing for a browser that already holds the cookie, or on a Phone Card', async () => {
  state.jar.prospect_visit = 'c'.repeat(64);
  await call();
  state.jar = {};
  state.screenQr = true;
  await call();
  expect(state.update).not.toHaveBeenCalled();
});
