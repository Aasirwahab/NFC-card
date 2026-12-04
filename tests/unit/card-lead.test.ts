import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job, JobContext } from '@/lib/jobs/types';

/**
 * T-030 / T-028: details shared from a card's portfolio become a lead for the card's
 * owner, and the owner is told. A written-but-unverified sticker may receive a lead but
 * is never claimed: no session, no tap, no card change.
 */

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  card: null as Row | null,
  session: null as Row | null,
  profile: null as Row | null,
  writes: [] as { table: string; op: 'insert' | 'update'; row: Row }[],
  rpc: vi.fn(),
  kick: vi.fn(),
  afters: [] as (() => Promise<void> | void)[],
  recordTap: vi.fn(),
  limits: [] as string[],
  rep: null as { userId: string } | null,
  staff: null as object | null,
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'user-agent': 'Mozilla/5.0 iPhone' }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (fn: () => Promise<void> | void) => {
    state.afters.push(fn);
  },
}));
vi.mock('@/lib/db/server', () => ({ getRep: async () => state.rep }));
vi.mock('@/lib/env', () => ({
  env: { CHAT_ENABLED: true, NEXT_PUBLIC_APP_URL: 'https://app.example' },
}));
vi.mock('@/lib/security/once', () => ({ claimOnce: async () => true }));
vi.mock('@/lib/auth/staff', () => ({ getStaff: async () => state.staff }));
vi.mock('@/lib/ops/verify', () => ({ verifyCardTap: async () => 'not_applicable' }));
vi.mock('@/lib/db/rep', () => ({ getProfile: async () => null }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
  useRouter: () => ({ refresh() {}, push() {} }),
}));
vi.mock('@/lib/email/mailer', () => ({ emailConfigured: () => true, sendEmail: vi.fn() }));
vi.mock('@/lib/jobs/kick', () => ({ kickWorkers: state.kick }));
vi.mock('@/lib/alert', () => ({ alert: () => {} }));
vi.mock('@/lib/landing/owner-tap', () => ({ recordOwnerCardTap: state.recordTap }));
vi.mock('@/lib/security/rate-limit', () => ({
  clientIp: () => '127.0.0.1',
  checkRateLimit: async (name: string, key: string) => {
    state.limits.push(`${name}:${key}`);
    return { allowed: true };
  },
  peekRateLimit: async () => true,
}));
vi.mock('@/lib/db/service', () => ({
  serviceClient: () => ({
    rpc: state.rpc,
    from: (table: string) => {
      const data =
        table === 'cards'
          ? state.card
          : table === 'sessions'
            ? state.session
            : table === 'profiles'
              ? state.profile
              : table === 'business_profiles'
                ? { company_name: 'TMA', website: null }
                : null;
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'order', 'limit']) q[m] = () => q;
      q.maybeSingle = async () => ({ data, error: null });
      q.insert = async (row: Row) => {
        state.writes.push({ table, op: 'insert', row });
        return { error: null };
      };
      q.update = (row: Row) => {
        state.writes.push({ table, op: 'update', row });
        const u: Record<string, unknown> = {};
        u.eq = () => u;
        u.then = (resolve: (v: unknown) => void) => resolve({ error: null });
        return u;
      };
      return q;
    },
  }),
}));

import { POST as share } from '@/app/api/landing/[code]/share/route';
import CardPage from '@/app/c/[code]/page';
import { OwnerCard } from '@/app/c/[code]/owner-card';
import { createNotifyCardLeadHandler, type CardLeadData } from '@/lib/notify/card-lead';

const CODE = 'ABCDEFGH';
const params = { params: Promise.resolve({ code: CODE }) };
const OWNER = '22222222-2222-4222-8222-222222222222';
const card = {
  id: 'card-1',
  user_id: OWNER,
  status: 'available',
  written_at: '2026-12-01T09:00:00Z',
  verified_at: null,
};
const profile = {
  full_name: 'Zaid H',
  title: null,
  photo_url: null,
  booking_url: null,
  linkedin_url: null,
  review_before_live: false,
};
const body = { name: 'Tom Hargreaves', email: 'Tom@BuildRite.co.uk', consent: true };
const post = (payload: unknown = body) =>
  share(
    new Request('https://example.com/x', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }),
    params,
  );

beforeEach(() => {
  vi.clearAllMocks();
  state.card = card;
  state.session = null;
  state.profile = profile;
  state.rpc.mockReset().mockResolvedValue({ data: true, error: null });
  state.writes = [];
  state.afters = [];
  state.limits = [];
  state.rep = null;
  state.staff = null;
  state.kick.mockResolvedValue({});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('POST /api/landing/[code]/share on a written-but-unverified card', () => {
  it('stores the lead for the owner, marked unverified, and queues the owner’s alert', async () => {
    const res = await post();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ saved: true });
    expect(state.rpc).toHaveBeenCalledWith('save_card_lead', {
      p_expected_owner: OWNER,
      p_card_id: 'card-1',
      p_email: 'tom@buildrite.co.uk',
      p_name: 'Tom Hargreaves',
      p_card_unverified: true,
      p_phone: null,
      p_company: null,
      p_note: null,
      p_consent_version: expect.any(String),
      p_notify: true,
    });
    await Promise.all(state.afters.map((fn) => fn()));
    expect(state.kick).toHaveBeenCalledOnce();
  });

  it('only calls the save RPC, with no session, tap or card write', async () => {
    await post();
    expect(state.rpc).toHaveBeenCalledOnce();
    expect(state.writes).toEqual([]);
    expect(state.recordTap).not.toHaveBeenCalled();
  });

  it('treats a repeat of the same email as a no-op that still succeeds: no overwrite, no second alert', async () => {
    state.rpc.mockResolvedValue({ data: false, error: null });
    const res = await post({ ...body, name: 'Someone Else', company: 'Overwrite Ltd' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ saved: true });
    expect(state.afters).toEqual([]);
  });

  it('returns a retryable failure if the card changed owners after resolution', async () => {
    state.rpc.mockResolvedValue({ data: null, error: { code: 'P0001' } });
    expect((await post()).status).toBe(503);
    expect(state.afters).toEqual([]);
  });

  it('rejects missing consent, a bad email and a wrong content type, storing nothing', async () => {
    expect((await post({ ...body, consent: false })).status).toBe(400);
    expect((await post({ ...body, email: 'nope' })).status).toBe(400);
    const plain = await share(
      new Request('https://example.com/x', { method: 'POST', body: JSON.stringify(body) }),
      params,
    );
    expect(plain.status).toBe(400);
    expect(state.writes).toEqual([]);
  });
});

describe('POST /api/landing/[code]/share elsewhere', () => {
  it('takes a lead on a verified card with no live session, marked as verified', async () => {
    state.card = { ...card, verified_at: '2026-12-01T09:05:00Z' };
    expect((await post()).status).toBe(200);
    expect(state.rpc).toHaveBeenCalledWith(
      'save_card_lead',
      expect.objectContaining({ p_card_unverified: false }),
    );
  });

  it('is a plain miss for a card with a live brief (its details go through /answers)', async () => {
    state.card = { ...card, status: 'registered', verified_at: '2026-12-01T09:05:00Z' };
    state.session = {
      id: 's1',
      user_id: OWNER,
      event_id: null,
      details_completed_at: '2026-12-01T10:00:00Z',
      prospect_name: 'Tom',
      problems: [],
      enrichment_status: 'completed',
      details_revision: 1,
    };
    expect((await post()).status).toBe(404);
    expect(state.writes).toEqual([]);
  });

  it('is a plain miss for an unknown card', async () => {
    state.card = null;
    expect((await post()).status).toBe(404);
    expect(state.writes).toEqual([]);
  });
});

describe('junk cannot spend limits or lock a booth card', () => {
  const raw = (text: string, type = 'application/json') =>
    share(
      new Request('https://example.com/x', {
        method: 'POST',
        headers: { 'content-type': type },
        body: text,
      }),
      params,
    );

  it('refuses an oversize body with 413 before any limiter or lookup', async () => {
    const res = await raw(JSON.stringify({ ...body, note: 'x'.repeat(5000) }));
    expect(res.status).toBe(413);
    expect(state.limits).toEqual([]);
    expect(state.writes).toEqual([]);
  });

  it('refuses a wrong type, broken JSON and an invalid lead without spending a limiter', async () => {
    expect((await raw('{}', 'text/plain')).status).toBe(400);
    expect((await raw('{nope')).status).toBe(400);
    expect((await post({ ...body, email: 'bad' })).status).toBe(400);
    expect((await post({ ...body, consent: false })).status).toBe(400);
    expect(state.limits).toEqual([]);
  });

  it('refuses a filled honeypot and stores nothing', async () => {
    expect((await post({ ...body, hp: 'http://spam.example' })).status).toBe(400);
    expect(state.limits).toEqual([]);
    expect(state.writes).toEqual([]);
    expect((await post({ ...body, hp: '' })).status).toBe(200);
  });

  it('spends the visitor’s own bucket first, and the card bucket only for a confirmed portfolio', async () => {
    await post();
    expect(state.limits).toContain('cardLeadIp:ip:127.0.0.1');
    expect(state.limits.at(-1)).toBe(`cardLeadCard:card:${CODE}`);
    // A code that is not a portfolio (unknown card) never touches the card bucket.
    state.limits = [];
    state.card = null;
    expect((await post()).status).toBe(404);
    expect(state.limits.some((l) => l.startsWith('cardLeadCard'))).toBe(false);
  });

  it('does not spend the card bucket for a card with a live brief', async () => {
    state.card = { ...card, status: 'registered', verified_at: '2026-12-01T09:05:00Z' };
    state.session = {
      id: 's1',
      user_id: OWNER,
      event_id: null,
      details_completed_at: '2026-12-01T10:00:00Z',
      prospect_name: 'Tom',
      problems: [],
      enrichment_status: 'completed',
      details_revision: 1,
    };
    expect((await post()).status).toBe(404);
    expect(state.limits.some((l) => l.startsWith('cardLeadCard'))).toBe(false);
  });

  it('refuses a signed-in staff preview and the owner’s own device, storing nothing', async () => {
    state.rep = { userId: 'someone-else' };
    state.staff = { email: 'staff@example.com' };
    expect((await post()).status).toBe(403);
    expect(state.writes).toEqual([]);
  });
});

describe('the page for a written-but-unverified card', () => {
  const render = async () =>
    (await CardPage({
      params: Promise.resolve({ code: CODE }),
      searchParams: Promise.resolve({}),
    } as never)) as {
      type: unknown;
      props: { resolved: { audience: string; unverified: boolean } };
    };

  it('is the portfolio and records no tap and no session', async () => {
    const page = await render();
    expect(page.type).toBe(OwnerCard);
    expect(page.props.resolved).toMatchObject({ audience: 'owner', unverified: true });
    await Promise.all(state.afters.map((fn) => fn()));
    expect(state.recordTap).not.toHaveBeenCalled();
    expect(state.rpc).not.toHaveBeenCalled();
    expect(state.writes).toEqual([]);
  });

  it('still records the tap for a checked card with no brief', async () => {
    state.card = { ...card, verified_at: '2026-12-01T09:05:00Z' };
    const page = await render();
    expect(page.type).toBe(OwnerCard);
    await Promise.all(state.afters.map((fn) => fn()));
    expect(state.recordTap).toHaveBeenCalledOnce();
  });
});

describe('the owner’s alert', () => {
  const lead: CardLeadData = {
    to: 'zaid@tma.example',
    repFirstName: 'Zaid',
    name: 'Tom Hargreaves',
    email: 'tom@buildrite.co.uk',
    phone: null,
    company: 'BuildRite',
    note: 'Quote please',
    cardUnverified: true,
    notifiedAt: null,
  };
  function run(data: CardLeadData | null, sendError?: Error) {
    const sent: { to: string; subject: string; text: string; replyTo?: string }[] = [];
    const marked: string[] = [];
    const load = vi.fn(async () => data);
    const handler = createNotifyCardLeadHandler({
      load,
      send: async (email) => {
        if (sendError) throw sendError;
        sent.push(email);
        return 'sent';
      },
      appUrl: 'https://taplead.app',
      markNotified: async (leadId) => {
        marked.push(leadId);
      },
      log: () => {},
    });
    const context = {
      job: {
        id: 'j1',
        session_id: null,
        lead_id: 'lead-1',
        payload: {},
      } as unknown as Job,
      step: async (_name: string, _ms: number, fn: () => Promise<unknown>) => fn(),
    } as unknown as JobContext;
    return { sent, marked, load, go: () => handler(context) };
  }

  it('emails the owner the details, where they came from, and a reply-to of the lead', async () => {
    const r = run(lead);
    await r.go();
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0]).toMatchObject({
      to: 'zaid@tma.example',
      subject: 'Tom shared their details',
      replyTo: 'tom@buildrite.co.uk',
      idempotencyKey: 'notify_card_lead:lead-1',
    });
    expect(r.sent[0]!.text).toContain('tom@buildrite.co.uk');
    expect(r.sent[0]!.text).toContain('BuildRite');
    expect(r.sent[0]!.text).toContain('written but not yet checked');
    expect(r.load).toHaveBeenCalledWith('lead-1');
    expect(r.marked).toEqual(['lead-1']);
  });

  it('keeps provider errors containing the visitor email out of job errors', async () => {
    const r = run(lead, new Error(`Invalid reply-to address: ${lead.email}`));
    await expect(r.go()).rejects.toThrow(/^card lead email send failed$/);
    expect(r.marked).toEqual([]);
  });

  it('never alerts twice and skips a missing lead or owner email', async () => {
    for (const data of [
      { ...lead, notifiedAt: '2026-12-04T10:01:00Z' },
      { ...lead, to: null },
      null,
    ]) {
      const r = run(data);
      await r.go();
      expect(r.sent).toEqual([]);
      expect(r.marked).toEqual([]);
    }
  });
});
