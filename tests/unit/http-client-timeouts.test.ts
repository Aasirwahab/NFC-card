import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiSend, apiUpload, NetworkError } from '@/lib/http/client';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A fetch that never answers, but honours an abort like the real one. */
function hangingFetch() {
  return vi.fn(
    (_path: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      }),
  );
}

describe('apiSend and apiUpload deadlines', () => {
  it('gives up on a call that never answers, as a timed-out NetworkError', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', hangingFetch());
    const result = apiSend('/api/x', 'PATCH', {}, { timeoutMs: 15_000 }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2);
    const error = await result;
    expect(error).toBeInstanceOf(NetworkError);
    expect((error as NetworkError).timedOut).toBe(true);
  });

  it('applies the deadline to an upload too', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', hangingFetch());
    const result = apiUpload('/api/up', new Blob(['x']), { timeoutMs: 30_000 }).catch(
      (e: unknown) => e,
    );
    await vi.advanceTimersByTimeAsync(30_001);
    expect(await result).toBeInstanceOf(NetworkError);
  });

  it('turns a dropped connection (fetch TypeError) into a NetworkError, not a timeout', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const error = await apiSend('/api/x', 'PATCH', {}, { timeoutMs: 15_000 }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(NetworkError);
    expect((error as NetworkError).timedOut).toBe(false);
  });

  it('lets a server answer through untouched, and clears its timer', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(JSON.stringify({ error: 'invalid_request' }), { status: 400 }),
      ),
    );
    const error = await apiSend('/api/x', 'PATCH', {}, { timeoutMs: 15_000 }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps a caller cancel as an AbortError so a superseded request can be ignored', async () => {
    vi.stubGlobal('fetch', hangingFetch());
    const controller = new AbortController();
    const result = apiSend('/api/x', 'POST', {}, { signal: controller.signal }).catch(
      (e: unknown) => e,
    );
    controller.abort();
    const error = await result;
    expect(error).not.toBeInstanceOf(NetworkError);
    expect((error as Error).name).toBe('AbortError');
  });

  it('adds no deadline or signal when none is asked for', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await apiSend('/api/x', 'POST', {});
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.signal).toBeUndefined();
  });
});
