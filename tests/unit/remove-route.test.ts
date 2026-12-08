import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/landing/[code]/remove/route';
import { screenCookieName, screenSessionId } from '@/lib/cards/screen-access';

const TOKEN = 'a'.repeat(64);
const state = vi.hoisted(() => ({
  jar: {} as Record<string, string>,
  card: {} as Record<string, unknown>,
  session: {} as Record<string, unknown>,
  rpc: vi.fn(),
  requestRow: null as Record<string, unknown> | null,
  requestHashSeen: null as string | null,
  limitCalls: [] as Array<[string, string]>,
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (k: string) => (k in state.jar ? { value: state.jar[k] } : undefined),
  }),
}));
vi.mock('@/lib/landing/contact', () => ({
  contactTokenHash: (t: string | undefined) =>
    t && /^[a-f0-9]{64}$/.test(t) ? createHash('sha256').update(t).digest('hex') : null,
  prospectAnswerHash: (
    _c: string,
    _s: unknown,
    jar: { get: (k: string) => { value: string } | undefined },
  ) => {
    const v = jar.get('prospect_answers')?.value;
    return v ? createHash('sha256').update(v).digest('hex') : null;
  },
}));
vi.mock('@/lib/auth/approval', () => ({ repMayUseApp: async () => true }));
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/security/rate-limit', () => ({
  clientIp: () => '127.0.0.1',
  checkRateLimit: async (name: string, key: string) => {
    state.limitCalls.push([name, key]);
    return { allowed: true };
  },
}));
vi.mock('@/lib/db/service', () => ({
  serviceClient: () => ({
    rpc: async (...args: unknown[]) => (state.rpc(...args), { error: null }),
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: (col: string, value: string) => {
          if (col === 'requester_token_hash') state.requestHashSeen = value;
          return query;
        },
        limit: () => query,
        maybeSingle: async () => ({
          data:
            table === 'cards'
              ? state.card
              : table === 'prospect_requests'
                ? state.requestRow
                : state.session,
          error: null,
        }),
      };
      return query;
    },
  }),
}));

const call = async () => {
  const res = await POST(new Request('https://x/api/landing/ABCDEFGH/remove', { method: 'POST' }), {
    params: Promise.resolve({ code: 'ABCDEFGH' }),
  });
  return [res.status, await res.json()];
};
const hash = createHash('sha256').update(TOKEN).digest('hex');

beforeEach(() => {
  state.jar = {};
  state.requestRow = null;
  state.requestHashSeen = null;
  state.rpc.mockReset();
  state.card = {
    id: 'c1',
    status: 'assigned',
    written_at: '2026-12-04T10:00:00Z',
    verified_at: '2026-12-04T10:01:00Z',
    screen_issued_at: null,
  };
  state.session = { id: 's1', user_id: 'u1', prospect_answer_token_hash: hash };
});

it('does nothing, and says nothing was removed, when only the code is known', async () => {
  expect(await call()).toEqual([200, { ok: true, removed: false }]);
  expect(state.rpc).not.toHaveBeenCalled();
});

it('does nothing for the wrong answers cookie, or when no answers were ever saved', async () => {
  state.jar.prospect_answers = 'b'.repeat(64);
  await call();
  state.jar.prospect_answers = TOKEN;
  state.session = { id: 's1', user_id: 'u1', prospect_answer_token_hash: null };
  await call();
  expect(state.rpc).not.toHaveBeenCalled();
});

it('deletes a physical card record for the browser that submitted details', async () => {
  state.jar.prospect_answers = TOKEN;
  expect(await call()).toEqual([200, { ok: true, removed: true }]);
  expect(state.rpc).toHaveBeenCalledWith('delete_session', { p_session_id: 's1', p_user_id: 'u1' });
});

it('needs the screen cookie for a Phone Card, and the answers cookie is not enough', async () => {
  state.card.screen_issued_at = '2026-12-04T10:00:00Z';
  state.session = {
    id: screenSessionId('ABCDEFGH', TOKEN)!,
    user_id: 'u1',
    prospect_answer_token_hash: hash,
  };
  state.jar.prospect_answers = TOKEN;
  await call();
  expect(state.rpc).not.toHaveBeenCalled();
  state.jar[screenCookieName('ABCDEFGH', state.session.id as string)] = TOKEN;
  await call();
  expect(state.rpc).toHaveBeenCalledTimes(1);
});

it('deletes a physical card record for a prospect who only asked for a call back', async () => {
  // Never submitted details: no answers hash on the session, only a request cookie.
  state.session = { id: 's1', user_id: 'u1', prospect_answer_token_hash: null };
  state.jar.prospect_requests = TOKEN;
  state.requestRow = { id: 'r1' };
  expect(await call()).toEqual([200, { ok: true, removed: true }]);
  expect(state.requestHashSeen).toBe(hash);
  expect(state.rpc).toHaveBeenCalledWith('delete_session', { p_session_id: 's1', p_user_id: 'u1' });
});

it('does nothing when the request cookie matches no request on this card', async () => {
  state.session = { id: 's1', user_id: 'u1', prospect_answer_token_hash: null };
  state.jar.prospect_requests = TOKEN;
  expect(await call()).toEqual([200, { ok: true, removed: false }]);
  expect(state.rpc).not.toHaveBeenCalled();
});

it('deletes for the first-visit browser, even if it never submitted or asked anything', async () => {
  state.session = {
    id: 's1',
    user_id: 'u1',
    prospect_answer_token_hash: null,
    prospect_visit_token_hash: hash,
  };
  state.jar.prospect_visit = TOKEN;
  expect(await call()).toEqual([200, { ok: true, removed: true }]);
  expect(state.rpc).toHaveBeenCalledWith('delete_session', { p_session_id: 's1', p_user_id: 'u1' });
});

it('does nothing for a different browser than the first visitor, or when none was recorded', async () => {
  state.session = {
    id: 's1',
    user_id: 'u1',
    prospect_answer_token_hash: null,
    prospect_visit_token_hash: hash,
  };
  state.jar.prospect_visit = 'b'.repeat(64);
  await call();
  state.session = {
    id: 's1',
    user_id: 'u1',
    prospect_answer_token_hash: null,
    prospect_visit_token_hash: null,
  };
  state.jar.prospect_visit = TOKEN;
  await call();
  expect(state.rpc).not.toHaveBeenCalled();
});

it('rate-limits per card and IP (plus a per-card cap), not per IP alone, so a venue Wi-Fi is not shared', async () => {
  state.limitCalls = [];
  await POST(new Request('http://t/x', { method: 'POST' }), {
    params: Promise.resolve({ code: 'ABCDEFGH' }),
  });
  expect(state.limitCalls).toEqual([
    ['landingRemove', 'card:ABCDEFGH:ip:127.0.0.1'],
    ['landingRemoveCard', 'card:ABCDEFGH'],
  ]);
});
