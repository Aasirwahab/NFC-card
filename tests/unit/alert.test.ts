import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ after: vi.fn(), notify: vi.fn() }));
vi.mock('next/server', () => ({ after: m.after }));
vi.mock('@/lib/alert-notify', () => ({ notifyStaff: m.notify }));

import { alert } from '@/lib/alert';

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  m.notify.mockResolvedValue('sent');
});

describe('alert', () => {
  it('registers the staff email with after() so the function stays alive until it is sent', async () => {
    alert('job_dead', { jobId: 'j1' });
    expect(m.after).toHaveBeenCalledTimes(1);
    await m.after.mock.calls[0]![0];
    expect(m.notify).toHaveBeenCalledWith('job_dead', { jobId: 'j1' });
  });

  it('still sends, and never throws, outside a request (after() throws)', async () => {
    m.after.mockImplementation(() => {
      throw new Error('after was called outside a request scope');
    });
    expect(() => alert('job_dead', {})).not.toThrow();
    await vi.waitFor(() => expect(m.notify).toHaveBeenCalledWith('job_dead', {}));
  });
});
