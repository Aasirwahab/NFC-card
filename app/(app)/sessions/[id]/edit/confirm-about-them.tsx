'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { apiSend } from '@/lib/http/client';

export const CONFIRMED_NOTE = 'Confirmed. Their page will be rewritten with this profile.';

/** "Yes, that's them": for a close name match, the server takes the profile's spelling. */
export function ConfirmAboutThem({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  // The refresh swaps this section, so it waits long enough for the note to be read.
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => router.refresh(), 4000);
    return () => clearTimeout(t);
  }, [done, router]);

  async function confirm() {
    setBusy(true);
    setError('');
    try {
      await apiSend(`/api/sessions/${encodeURIComponent(sessionId)}/profile`, 'POST');
      setDone(true);
    } catch {
      setError('Could not confirm. It may have been removed.');
      setBusy(false);
    }
  }

  if (done) {
    return (
      <p role="status" className="bg-ok-bg text-ok rounded-lg px-3 py-2 text-sm font-medium">
        {CONFIRMED_NOTE}
      </p>
    );
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button type="button" size="sm" className="min-h-11" disabled={busy} onClick={confirm}>
        Yes, that&apos;s them
      </Button>
      {error ? (
        <p role="alert" className="text-crit text-sm">
          {error}
        </p>
      ) : null}
    </div>
  );
}
