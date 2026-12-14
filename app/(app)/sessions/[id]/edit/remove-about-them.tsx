'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { apiSend } from '@/lib/http/client';

export const REMOVED_NOTE = 'Removed. Their page will be rewritten without it.';

/** "Not them? Remove": drops the LinkedIn facts for this lead. */
export function RemoveAboutThem({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  // The refresh drops this whole section, so it waits long enough for the note to be read.
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => router.refresh(), 4000);
    return () => clearTimeout(t);
  }, [done, router]);

  async function remove() {
    setBusy(true);
    setError('');
    try {
      await apiSend(`/api/sessions/${encodeURIComponent(sessionId)}/profile`, 'DELETE');
      setDone(true);
    } catch {
      setError('Could not remove. Try again.');
      setBusy(false);
    }
  }

  if (done) {
    return (
      <p role="status" className="bg-ok-bg text-ok rounded-lg px-3 py-2 text-sm font-medium">
        {REMOVED_NOTE}
      </p>
    );
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="min-h-11"
        disabled={busy}
        onClick={remove}
      >
        Not them? Remove
      </Button>
      {error ? (
        <p role="alert" className="text-crit text-sm">
          {error}
        </p>
      ) : null}
    </div>
  );
}
