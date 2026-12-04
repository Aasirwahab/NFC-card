import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  card: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/lib/auth/staff', () => ({ requireStaff: async () => ({ email: 'staff@x.co' }) }));
vi.mock('@/lib/ops/audit', () => ({ audit: vi.fn() }));
vi.mock('@/lib/ops/verify', () => ({ verifyCardTap: vi.fn() }));
vi.mock('@/lib/cards/issue-batch', () => ({ issueBatch: vi.fn() }));
vi.mock('@/lib/auth/approval', () => ({ repMayUseApp: async () => true }));
vi.mock('@/lib/db/server', () => ({ getRep: async () => ({ userId: 'u1', email: 'a@b.co' }) }));
vi.mock('@/lib/db/service', () => ({
  serviceClient: () => ({
    rpc: mocks.rpc,
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ['eq', 'is', 'select']) chain[m] = () => chain;
      if (table === 'cards') {
        chain.update = (values: unknown) => {
          mocks.update(values);
          return {
            eq: () => ({ eq: () => ({ is: () => ({ select: async () => ({ data: [] }) }) }) }),
          };
        };
        chain.maybeSingle = async () => ({ data: mocks.card() });
      } else chain.maybeSingle = async () => ({ data: null });
      return chain;
    },
  }),
}));

import { resetCardAction } from '@/app/(ops)/ops/actions';
import { POST as tapRegister } from '@/app/api/sessions/tap-register/route';
import { cardMayGoLive } from '@/lib/domain/render-state';

beforeEach(() => vi.resetAllMocks());

describe('resetCardAction', () => {
  it('clears the sticker serial along with written and verified', async () => {
    const form = new FormData();
    form.set('code', 'K7M3PQ2X');
    form.set('batchId', '');
    await resetCardAction(form);
    expect(mocks.update).toHaveBeenCalledWith({
      written_at: null,
      verified_at: null,
      tag_uid: null,
    });
  });
});

describe('a card going live', () => {
  it('needs a verified sticker, or a Phone Card', () => {
    expect(cardMayGoLive({ screen_issued_at: null, verified_at: null })).toBe(false);
    expect(cardMayGoLive({ screen_issued_at: null, verified_at: 't' })).toBe(true);
    expect(cardMayGoLive({ screen_issued_at: 't', verified_at: null })).toBe(true);
  });

  it('tap-register refuses an unverified card before claiming it', async () => {
    mocks.card.mockReturnValue({ screen_issued_at: null, verified_at: null });
    const res = await tapRegister(
      new Request('http://localhost/api/sessions/tap-register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          session_id: crypto.randomUUID(),
          code: 'K7M3PQ2X',
          registered_by: 'rep',
        }),
      }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'card_not_verified' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
