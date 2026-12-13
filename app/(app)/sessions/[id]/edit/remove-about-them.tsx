'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { apiSend } from '@/lib/http/client';

/** "Not them? Remove": drops the LinkedIn facts for this lead. */
export function RemoveAboutThem({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function remove() {
    setBusy(true);
    setError('');
    try {
      await apiSend(`/api/sessions/${encodeURIComponent(sessionId)}/profile`, 'DELETE');
      router.refresh();
    } catch {
      setError('Could not remove. Try again.');
      setBusy(false);
    }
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
