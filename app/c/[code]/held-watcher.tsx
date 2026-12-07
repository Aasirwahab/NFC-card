'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { apiGet } from '@/lib/http/client';

const POLL_INTERVAL_MS = 10_000;
const GIVE_UP_MS = 20 * 60_000;

/**
 * Refresh the holding page after approval, or the portfolio once the rep's note exists
 * ('writing'). On a Phone Card portfolio, offer the next page without closing a
 * prospect's in-progress details form.
 */
export function HeldWatcher({
  code,
  waitingFor = 'held',
}: {
  code: string;
  waitingFor?: 'held' | 'portfolio' | 'writing';
}) {
  const router = useRouter();
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let checking = false;
    const poll = setInterval(async () => {
      if (cancelled || checking || document.visibilityState === 'hidden') return;
      checking = true;
      try {
        // Status only: no prospect data crosses this wire.
        const { status } = await apiGet<{ status: string }>(
          `/api/landing/${encodeURIComponent(code)}/status`,
        );
        if (!cancelled && status !== waitingFor) {
          clearInterval(poll);
          if (waitingFor === 'portfolio') setAvailable(true);
          else router.refresh();
        }
      } catch {
        // Offline or refused: leave the current page in place.
      } finally {
        checking = false;
      }
    }, POLL_INTERVAL_MS);
    const giveUp = setTimeout(() => clearInterval(poll), GIVE_UP_MS);
    return () => {
      cancelled = true;
      clearInterval(poll);
      clearTimeout(giveUp);
    };
  }, [code, router, waitingFor]);

  return available ? (
    <Button type="button" className="mt-4" onClick={() => router.refresh()}>
      Open your page
    </Button>
  ) : null;
}
