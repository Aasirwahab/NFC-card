import { beforeEach, describe, expect, it, vi } from 'vitest';

const r = vi.hoisted(() => ({ set: vi.fn(), eval: vi.fn(), exists: vi.fn() }));

vi.mock('@/lib/env', () => ({
  env: {
    UPSTASH_REDIS_REST_URL: 'https://redis.test',
    UPSTASH_REDIS_REST_TOKEN: 'x',
    VERCEL_ENV: 'production',
  },
}));
vi.mock('@upstash/redis', () => ({
  Redis: class {
    set = r.set;
    eval = r.eval;
    exists = r.exists;
  },
}));

import { acquireLease, isHeld, releaseLease, renewLease } from '@/lib/security/once';

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('lease with an ownership token', () => {
  it('stores a random token with NX and no date in the key', async () => {
    r.set.mockResolvedValue('OK');
    const token = await acquireLease('purge', 360);
    expect(token).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.set).toHaveBeenCalledWith('taplead:lease:purge', token, { nx: true, ex: 360 });
  });

  it('is refused while held, and when Redis is down', async () => {
    r.set.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('down'));
    expect(await acquireLease('purge', 360)).toBeNull();
    expect(await acquireLease('purge', 360)).toBeNull();
  });

  it('renews and releases by comparing the token inside Redis', async () => {
    r.eval.mockResolvedValue(1);
    expect(await renewLease('purge', 'tok', 300)).toBe(true);
    expect(r.eval).toHaveBeenLastCalledWith(
      expect.stringContaining("get', KEYS[1]) == ARGV[1]"),
      ['taplead:lease:purge'],
      ['tok', '300'],
    );
    await releaseLease('purge', 'tok');
    expect(r.eval).toHaveBeenLastCalledWith(
      expect.stringContaining('del'),
      ['taplead:lease:purge'],
      ['tok'],
    );
  });

  it('reports a lease someone else now holds as not renewed', async () => {
    r.eval.mockResolvedValue(0);
    expect(await renewLease('purge', 'old', 300)).toBe(false);
  });
});

describe('isHeld', () => {
  it('reads a flag, and fails closed when asked', async () => {
    r.exists
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0)
      .mockRejectedValueOnce(new Error('x'));
    expect(await isHeld('k')).toBe(true);
    expect(await isHeld('k')).toBe(false);
    expect(await isHeld('k', { failClosed: true })).toBe(true);
  });
});
