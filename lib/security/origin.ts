import { env } from '@/lib/env';

/**
 * True when the request's Origin header is exactly this app's own origin
 * (NEXT_PUBLIC_APP_URL). A browser always sends Origin on a cross-site or same-site
 * POST, so a missing or different one is a script or another site, never the page.
 */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    return origin === new URL(env.NEXT_PUBLIC_APP_URL).origin;
  } catch {
    return false;
  }
}
