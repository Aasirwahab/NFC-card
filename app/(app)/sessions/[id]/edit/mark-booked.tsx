'use client';

import { useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { apiSend } from '@/lib/http/client';
import { instantFromLocalInput } from '@/lib/booking/local-time';

/**
 * For reps whose booking link sends no webhook: say the lead booked, optionally when.
 * Cal.com bookings arrive by themselves and are shown by the server as read-only.
 */
export function MarkBooked({
  sessionId,
  booked,
}: {
  sessionId: string;
  /** The server's view: null = not booked; manual says whether Undo is allowed. */
  booked: { id: string; label: string; manual: boolean } | null;
}) {
  const router = useRouter();
  const [when, setWhen] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = `/api/sessions/${encodeURIComponent(sessionId)}/booked`;

  // The field is read in this browser's zone, which may differ from the profile's.
  const zone = useSyncExternalStore(
    () => () => {},
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => '',
  );

  async function run(method: 'POST' | 'DELETE') {
    setBusy(true);
    setError('');
    try {
      if (method === 'POST') {
        await apiSend(path, 'POST', when ? { startsAt: instantFromLocalInput(when) } : {});
      } else {
        await apiSend(`${path}?booking=${encodeURIComponent(booked?.id ?? '')}`, 'DELETE');
      }
      setWhen('');
      router.refresh();
    } catch {
      setError('Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Booking" className="border-line bg-surface my-4 rounded-xl border p-4">
      {booked ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-ink text-sm font-semibold" role="status">
            Booked · {booked.label}
          </p>
          {booked.manual ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => run('DELETE')}
            >
              Undo
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-ink-2 grid gap-1 text-sm">
            {zone ? `When (optional) · Your time (${zone})` : 'When (optional)'}
            <input
              type="datetime-local"
              value={when}
              onChange={(event) => setWhen(event.target.value)}
              className="border-line bg-surface text-ink h-11 rounded-lg border px-3 text-base"
            />
          </label>
          <Button type="button" disabled={busy} onClick={() => run('POST')}>
            Mark as booked
          </Button>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-crit mt-2 text-sm">
          {error}
        </p>
      ) : null}
    </section>
  );
}
