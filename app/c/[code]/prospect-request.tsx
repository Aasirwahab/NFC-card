'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiError, apiGet, apiSend } from '@/lib/http/client';
import { pollRequests } from '@/lib/browser/request-poll';
import {
  bestTimeLabels,
  channelLabels,
  looksLikeRequestContact,
  requestChannels,
  requestConsent,
  type BestTime,
  type RequestChannel,
  type RequestKind,
} from '@/lib/domain/prospect-requests-view';
import styles from '@/components/prospect-request.module.css';

type RequestStatus = {
  request: {
    id: string;
    kind: RequestKind;
    channel: RequestChannel;
    best_time: BestTime | null;
    status: 'open' | 'withdrawn' | 'done';
  } | null;
};

export function ProspectRequest({ code, first }: { code: string; first: string }) {
  const [request, setRequest] = useState<RequestStatus['request']>(null);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<RequestKind>('call');
  const [channel, setChannel] = useState<RequestChannel>('call');
  const [contact, setContact] = useState('');
  const [bestTime, setBestTime] = useState<BestTime | null>(null);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = request?.status === 'open' ? request : null;
  const pendingId = pending?.id;
  const path = `/api/landing/${encodeURIComponent(code)}/answers/request`;

  useEffect(() => {
    if (open) return;
    if (pendingId) return pollRequests<RequestStatus>(path, (state) => setRequest(state.request));
    let active = true;
    void apiGet<RequestStatus>(path)
      .then((state) => {
        if (active) setRequest(state.request);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [path, open, pendingId]); // Keep polling until this request is answered or withdrawn.

  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);

  function show(next: RequestKind) {
    setKind(next);
    setChannel(
      next === 'call' ? 'call' : pending && pending.channel !== 'call' ? pending.channel : 'email',
    );
    setContact('');
    setBestTime(pending?.best_time ?? null);
    setChecked(false);
    setError('');
    setOpen(true);
  }
  async function submit() {
    if (!checked || !looksLikeRequestContact(channel, contact)) {
      setError(
        channel === 'email'
          ? 'Please enter your email address and confirm below.'
          : 'Please enter a UK mobile number and confirm below.',
      );
      return;
    }
    setBusy(true);
    setError('');
    try {
      const status = await apiSend<RequestStatus>(path, 'POST', {
        kind,
        channel,
        contact,
        bestTime,
        consent: true,
      });
      setRequest(status.request);
      setOpen(false);
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.status === 409
          ? caught.message === 'request_closed'
            ? 'This contact is closed to new requests.'
            : 'There may already be a request for this page. Close this and check again.'
          : caught instanceof ApiError && caught.status === 429
            ? 'Too many attempts. Please try again later.'
            : caught instanceof ApiError && caught.status === 400
              ? 'Please check your contact details and try again.'
              : 'Could not save just now. Please try again in a moment.',
      );
    } finally {
      setBusy(false);
    }
  }
  async function withdraw() {
    if (!pending) return;
    setBusy(true);
    setError('');
    try {
      const status = await apiSend<RequestStatus>(path, 'DELETE', { requestId: pending.id });
      setRequest(status.request);
      setOpen(false);
    } catch {
      setError('Could not cancel just now. Please try again in a moment.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={styles.section} aria-label="What would help next?">
      {pending ? (
        <>
          <p className={styles.label} role="status">
            {first} has your request.
          </p>
          <button type="button" className={styles.link} onClick={() => show(pending.kind)}>
            Update or cancel my request
          </button>
        </>
      ) : (
        <>
          <h2 className={styles.label}>What would help next?</h2>
          <div className="flex flex-wrap gap-x-4">
            <button
              type="button"
              className={`${styles.link} max-w-full wrap-anywhere whitespace-normal`}
              onClick={() => show('call')}
            >
              Ask {first} to call me
            </button>
            <button type="button" className={styles.link} onClick={() => show('details')}>
              Send me the details
            </button>
          </div>
        </>
      )}
      {request?.status === 'withdrawn' ? <p role="status">Your request was cancelled.</p> : null}
      {request?.status === 'done' ? (
        <p role="status">{first} marked your request complete.</p>
      ) : null}
      <dialog
        ref={dialog}
        className={styles.sheet}
        aria-labelledby="request-title"
        onCancel={(event) => {
          if (busy) event.preventDefault();
          else setOpen(false);
        }}
        onClose={() => setOpen(false)}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="request-title" className="min-w-0 text-lg font-semibold wrap-anywhere">
            {kind === 'call' ? `Ask ${first} to call me` : 'Send me the details'}
          </h2>
          <button
            type="button"
            className={`${styles.link} shrink-0`}
            disabled={busy}
            onClick={() => setOpen(false)}
          >
            Close
          </button>
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset disabled={busy} className="mt-4">
            <legend className={styles.label}>How would you like to hear from {first}?</legend>
            <div className={styles.choices}>
              {requestChannels
                .filter((option) => (kind === 'call' ? option === 'call' : option !== 'call'))
                .map((option) => (
                  <button
                    type="button"
                    key={option}
                    aria-pressed={channel === option}
                    className={styles.choice}
                    onClick={() => {
                      setChannel(option);
                      setChecked(false);
                      setError('');
                      if (option === 'email' || channel === 'email') setContact('');
                    }}
                  >
                    {channelLabels[option]}
                  </button>
                ))}
            </div>
            <label htmlFor="request-contact" className={`${styles.label} mt-4 block`}>
              {channel === 'email' ? 'Email address' : 'UK mobile number'}
            </label>
            <input
              id="request-contact"
              className={styles.input}
              type={channel === 'email' ? 'email' : 'tel'}
              autoComplete={channel === 'email' ? 'email' : 'tel'}
              autoCapitalize="none"
              spellCheck={false}
              required
              maxLength={254}
              value={contact}
              onChange={(event) => {
                setContact(event.target.value);
              }}
              aria-describedby="request-consent"
            />
          </fieldset>
          <fieldset disabled={busy} className="mt-4">
            <legend className={styles.label}>
              Best time <span className={styles.hint}>(optional)</span>
            </legend>
            <div className={styles.choices}>
              {(Object.keys(bestTimeLabels) as BestTime[]).map((time) => (
                <button
                  type="button"
                  key={time}
                  className={styles.choice}
                  aria-pressed={bestTime === time}
                  onClick={() => setBestTime(bestTime === time ? null : time)}
                >
                  {bestTimeLabels[time]}
                </button>
              ))}
            </div>
          </fieldset>
          <label
            className="mt-5 flex min-h-11 items-start gap-3 text-sm leading-relaxed"
            id="request-consent"
          >
            <input
              type="checkbox"
              required
              disabled={busy}
              checked={checked}
              onChange={(event) => setChecked(event.target.checked)}
              className="mt-1 h-5 w-5 shrink-0"
            />
            <span>{requestConsent(first, channel)}</span>
          </label>
          {error ? (
            <p className="text-crit mt-2 text-sm" role="alert">
              {error}
            </p>
          ) : null}
          <button type="submit" className={styles.submit} disabled={busy}>
            {busy ? 'Saving…' : 'Send my request'}
          </button>
        </form>
        {pending ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void withdraw()}
            className={styles.link}
          >
            Cancel my request
          </button>
        ) : null}
      </dialog>
    </section>
  );
}
