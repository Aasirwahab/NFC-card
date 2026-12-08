import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  email: false,
  claim: vi.fn(),
  rpc: vi.fn(),
  alert: vi.fn(),
  set: vi.fn(),
  read: vi.fn(),
  release: vi.fn(),
  kick: vi.fn(),
}));

vi.mock('@/lib/env', () => ({ env: { CRON_SECRET: 's'.repeat(32), RETENTION_MONTHS: 12 } }));
vi.mock('@/lib/email/mailer', () => ({ emailConfigured: () => m.email }));
vi.mock('@/lib/alert', () => ({ alert: m.alert }));
vi.mock('@/lib/db/service', () => ({ serviceClient: () => ({ rpc: m.rpc }) }));
vi.mock('@/lib/jobs/kick', () => ({
  kickWorkers: async () => (m.kick(), { staleQueued: 0, claimable: 0, running: 0 }),
}));
vi.mock('@/lib/jobs/store', () => ({ supabaseJobStore: { reap: async () => [] } }));
vi.mock('@/lib/security/once', () => ({
  claimOnce: m.claim,
  setMarker: m.set,
  readMarker: m.read,
  releaseOnce: m.release,
}));

import { GET } from '@/app/api/cron/jobs/route';

const call = () =>
  GET(
    new Request('http://t/api/cron/jobs', {
      headers: { authorization: `Bearer ${'s'.repeat(32)}` },
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  m.rpc.mockResolvedValue({ data: 0, error: null });
  m.email = false;
  m.read.mockResolvedValue(null);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('cron retention purge claim', () => {
  it('claims the day with failClosed, so a Redis outage cannot repeat the purge', async () => {
    m.claim.mockResolvedValue(false);
    const body = await (await call()).json();
    expect(m.claim).toHaveBeenCalledWith(expect.stringMatching(/^retention-purge:\d{4}-/), 93600, {
      failClosed: true,
    });
    expect(m.rpc).not.toHaveBeenCalledWith('purge_expired_sessions', expect.anything());
    expect(body.purged).toBeNull();
  });

  it('purges when it wins the claim', async () => {
    m.claim.mockResolvedValue(true);
    expect((await (await call()).json()).purged).toBe(0);
    expect(m.rpc).toHaveBeenCalledWith('purge_expired_sessions', { p_months: 12 });
  });

  it('kicks the workers before the purge, so a hanging Redis cannot delay the queue', async () => {
    const order: string[] = [];
    m.kick.mockImplementation(() => order.push('kick'));
    m.claim.mockImplementation(async () => (order.push('claim'), true));
    await call();
    expect(order).toEqual(['kick', 'claim']);
  });

  it('logs what was purged and records the success time', async () => {
    m.claim.mockResolvedValue(true);
    m.rpc.mockResolvedValue({ data: 4, error: null });
    await call();
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('"sessions":4'));
    expect(m.set).toHaveBeenCalledWith('retention-purge-ok', expect.any(Number));
  });

  it('gives the day back when the purge fails, so the next sweep retries it', async () => {
    m.claim.mockResolvedValue(true);
    m.rpc.mockImplementation(async (name: string) =>
      name === 'purge_expired_sessions'
        ? { data: null, error: { message: 'lock timeout' } }
        : { data: 0, error: null },
    );
    await call();
    expect(m.release).toHaveBeenCalledWith(m.claim.mock.calls[0]![0]);
    expect(m.set).not.toHaveBeenCalled();
  });

  it('keeps purging past a full batch of 500, and stops at the first short one', async () => {
    m.claim.mockResolvedValue(true);
    const batches = [500, 500, 37];
    m.rpc.mockImplementation(async (name: string) => ({
      data: name === 'purge_expired_sessions' ? batches.shift() : 0,
      error: null,
    }));
    expect((await (await call()).json()).purged).toBe(1037);
    expect(m.rpc.mock.calls.filter(([name]) => name === 'purge_expired_sessions')).toHaveLength(3);
    expect(m.release).not.toHaveBeenCalled();
  });

  it('alerts when the purge fails and has not succeeded for 3 days', async () => {
    m.claim.mockResolvedValue(true);
    m.rpc.mockImplementation(async (name: string) =>
      name === 'purge_expired_sessions'
        ? { data: null, error: { message: 'boom' } }
        : { data: 0, error: null },
    );
    m.read.mockResolvedValue(new Date(Date.now() - 4 * 86_400_000).toISOString());
    await call();
    expect(m.alert).toHaveBeenCalledWith('retention_purge_stale', expect.anything());
    m.alert.mockClear();
    m.read.mockResolvedValue(new Date(Date.now() - 86_400_000).toISOString());
    await call();
    expect(m.alert).not.toHaveBeenCalled();
  });
});

describe('cron request-alert sweep', () => {
  it('re-queues unalerted callback requests when email is configured', async () => {
    m.claim.mockResolvedValue(false);
    m.email = true;
    m.rpc.mockImplementation(async (name: string) => ({
      data: name === 'queue_request_alerts' ? 2 : 0,
      error: null,
    }));
    expect((await (await call()).json()).requestAlertsQueued).toBe(2);
  });

  it('does not sweep with email off: the job could send nothing and would loop', async () => {
    m.claim.mockResolvedValue(false);
    await call();
    expect(m.rpc).not.toHaveBeenCalledWith('queue_request_alerts');
  });
});
