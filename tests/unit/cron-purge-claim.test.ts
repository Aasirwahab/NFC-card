import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ claim: vi.fn(), rpc: vi.fn(), email: false }));

vi.mock('@/lib/env', () => ({ env: { CRON_SECRET: 's'.repeat(32), RETENTION_MONTHS: 12 } }));
vi.mock('@/lib/email/mailer', () => ({ emailConfigured: () => m.email }));
vi.mock('@/lib/alert', () => ({ alert: vi.fn() }));
vi.mock('@/lib/db/service', () => ({ serviceClient: () => ({ rpc: m.rpc }) }));
vi.mock('@/lib/jobs/kick', () => ({
  kickWorkers: async () => ({ staleQueued: 0, claimable: 0, running: 0 }),
}));
vi.mock('@/lib/jobs/store', () => ({ supabaseJobStore: { reap: async () => [] } }));
vi.mock('@/lib/security/once', () => ({ claimOnce: m.claim }));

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
