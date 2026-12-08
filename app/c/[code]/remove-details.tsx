'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { apiSend } from '@/lib/http/client';
import { RemovedCard } from './removed-card';

/**
 * "Remove my details": the prospect deleting the record made about them, without
 * emailing anyone. Ask for confirmation before hiding or deleting the record.
 */
export function RemoveDetails({ code }: { code: string }) {
  const [step, setStep] = useState<
    'idle' | 'confirm' | 'busy' | 'done' | 'pending' | 'request_done' | 'unproven' | 'error'
  >('idle');

  async function remove() {
    setStep('busy');
    try {
      const result = await apiSend<{
        removed?: boolean;
        scope?: 'session' | 'request' | 'pending';
      }>(`/api/landing/${code}/remove`, 'POST', {});
      if (!result?.removed) setStep('unproven');
      else if (result.scope === 'request') setStep('request_done');
      else setStep(result.scope === 'pending' ? 'pending' : 'done');
      // The open page still holds the name and pitch, so the confirmation covers it. A reload
      // is the ordinary not-found: the server does not tell anyone but the rep that a
      // removal happened (lib/db/landing.ts).
    } catch {
      setStep('error');
    }
  }

  if (step === 'pending' || step === 'done') {
    return createPortal(
      <div role="status" className="fixed inset-0 z-50 overflow-y-auto bg-white">
        <RemovedCard
          note={
            step === 'pending'
              ? 'Your details are hidden. They are scheduled for deletion after seven days.'
              : 'Done. Your details have been removed and this page no longer shows them.'
          }
        />
      </div>,
      document.body,
    );
  }

  if (step === 'request_done') {
    return (
      <p role="status" className="text-ink mt-4 text-[13px]">
        Done. Your call-back request and the contact details you gave with it have been removed.
      </p>
    );
  }

  if (step === 'unproven') {
    return (
      <p role="status" className="text-ink mt-4 text-[13px]">
        We can&rsquo;t confirm from this browser that these details are yours, so nothing was
        removed.{' '}
        <a href="/privacy" className="underline underline-offset-2">
          Ask for removal on the Privacy page
        </a>
        .
      </p>
    );
  }

  if (step === 'confirm' || step === 'busy' || step === 'error') {
    return (
      <div className="mt-4 text-[13px]">
        <p className="text-ink-2">
          Remove my details? They will be hidden right away. If you only opened the card, the rep
          can restore the page within seven days.
        </p>
        {step === 'error' ? (
          <p role="alert" className="text-crit mt-1">
            That did not work. Try again, or email us from the Privacy page.
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap gap-x-4">
          <button
            type="button"
            onClick={remove}
            disabled={step === 'busy'}
            className="text-crit inline-flex min-h-11 items-center font-medium underline underline-offset-2"
          >
            {step === 'busy' ? 'Removing…' : 'Yes, remove my details'}
          </button>
          <button
            type="button"
            onClick={() => setStep('idle')}
            className="[@media(hover:hover)_and_(pointer:fine)]:hover:text-ink-2 inline-flex min-h-11 items-center underline underline-offset-2"
          >
            Keep them
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setStep('confirm')}
        className="[@media(hover:hover)_and_(pointer:fine)]:hover:text-ink-2 inline-flex min-h-11 items-center underline underline-offset-2"
      >
        Remove my details
      </button>
      <p className="text-ink-3 text-[12px] normal-case">
        Removal only works in the browser you opened this page in. From another device, use the
        Privacy page.
      </p>
    </div>
  );
}
