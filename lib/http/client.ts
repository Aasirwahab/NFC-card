/**
 * The browser's only way to call our own API.
 *
 * `lib/http` is the single place in the codebase allowed to touch `fetch`
 * (§22.4, enforced by ESLint). That rule exists for the SSRF surface — the
 * server fetching URLs it did not choose — but keeping browser calls here too
 * means the rule has no exceptions, and an exception is how a rule like this
 * eventually stops being true.
 *
 * SAME ORIGIN ONLY. This is not `safeFetch`: it carries none of the DNS, redirect
 * or size guards, because it is never given an attacker-influenced URL. The
 * assertion below is what keeps that true.
 */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * The message to show for a failed call. A validation failure carries the first
 * rule that broke ("Enter a valid email address."), which is far more useful than
 * the machine code ("invalid_request"); otherwise the code, then the status.
 */
export function failureMessage(parsed: unknown, fallback: string): string {
  if (typeof parsed !== 'object' || parsed === null) return fallback;
  const body = parsed as { error?: unknown; issues?: unknown; message?: unknown };
  // A spent daily budget carries a plain sentence for the rep to read as it is.
  if (body.error === 'daily_limit' && typeof body.message === 'string') return body.message;
  if (Array.isArray(body.issues)) {
    const first = body.issues[0] as { message?: unknown } | undefined;
    if (first && typeof first.message === 'string' && first.message) return first.message;
  }
  return 'error' in body ? String(body.error) : fallback;
}

/** The message of a daily-budget refusal (429), or null for any other failure. */
export function dailyLimitMessage(caught: unknown): string | null {
  if (
    caught instanceof ApiError &&
    caught.status === 429 &&
    caught.message.startsWith('Daily limit')
  ) {
    return caught.message;
  }
  return null;
}

function assertSameOrigin(path: string): void {
  if (!path.startsWith('/') || path.startsWith('//')) {
    throw new Error(`apiFetch takes a same-origin path, got "${path}"`);
  }
}

async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  assertSameOrigin(path);
  return fetch(path, { cache: 'no-store', ...init });
}

/** GET a same-origin JSON endpoint. Throws ApiError on a non-2xx response. */
export async function apiGet<T>(path: string): Promise<T> {
  const response = await apiFetch(path);
  if (!response.ok) {
    throw new ApiError(response.status, `GET ${path} failed with ${response.status}`);
  }
  return (await response.json()) as T;
}

/** POST, PUT, PATCH or DELETE JSON to a same-origin endpoint. */
export async function apiSend<T>(
  path: string,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  body?: unknown,
): Promise<T> {
  const response = await apiFetch(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (!response.ok) {
    let message = `${method} ${path} failed with ${response.status}`;
    try {
      message = failureMessage(await response.json(), message);
    } catch {
      // Not JSON. The status-based message above is what the caller gets.
    }
    throw new ApiError(response.status, message);
  }

  return (await response.json()) as T;
}

/** POST a binary body (a photo) to a same-origin endpoint. Throws ApiError on non-2xx. */
export async function apiUpload<T>(path: string, body: Blob): Promise<T> {
  const response = await apiFetch(path, {
    method: 'POST',
    headers: { 'content-type': body.type || 'application/octet-stream' },
    body,
  });

  if (!response.ok) {
    let message = `POST ${path} failed with ${response.status}`;
    try {
      message = failureMessage(await response.json(), message);
    } catch {
      // Not JSON: keep the status-based message.
    }
    throw new ApiError(response.status, message);
  }

  return (await response.json()) as T;
}
