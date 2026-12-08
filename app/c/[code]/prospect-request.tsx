'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiError, apiGet, apiSend } from '@/lib/http/client';
import { hasProspectProof } from '@/lib/browser/prospect-seen';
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
import { useCtaChain } from './cta-chain';

type RequestStatus = {
  request: {
    id: string;
    kind: RequestKind;
    channel: RequestChannel;
    best_time: BestTime | null;
    status: 'open' | 'withdrawn' | 'done';
  } | null;
};

export function ProspectRequest({
  code,
  first,
  canAsk = true,
  booked = false,
  alwaysRead = false,
}: {
  code: string;
  first: string;
  /** False once the conversation is closed (e.g. a booking): new requests would be refused. */
  canAsk?: boolean;
  /** A meeting is booked: no new or edited requests, just the confirmation. */
  booked?: boolean;
  /** A Phone Card proves itself with its screen cookie, which has no flag: always read. */
  alwaysRead?: boolean;
}) {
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
  const pendingKind = pending?.kind;
  const path = `/api/landing/${encodeURIComponent(code)}/answers/request`;
  const seenOnce = useRef(false);

  // The first read runs once and is not cancelled by opening the sheet.
  useEffect(() => {
    // No proof cookie in this browser: the answer can only be "no request", so don't ask.
    if (!alwaysRead && !hasProspectProof('prospect_requests', 'prospect_answers')) return;
    let active = true;
    void apiGet<RequestStatus>(path)
      .then((state) => {
        if (active) setRequest(state.request);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [path, alwaysRead]);

  useEffect(() => {
    if (open) return;
    if (pendingId) return pollRequests<RequestStatus>(path, (state) => setRequest(state.request));
    if (!seenOnce.current) {
      seenOnce.current = true;
      return;
    }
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

  // "Reply to {rep}" elsewhere on the page opens this same sheet: same form, same consent.
  const { replyRequests } = useCtaChain();
  const seenReplies = useRef(replyRequests);
  useEffect(() => {
    if (replyRequests === seenReplies.current) return;
    seenReplies.current = replyRequests;
    if (open || busy) return; // never wipe a form that is open or sending
    if (!canAsk && !pendingKind) return;
    show(pendingKind ?? 'details');
  }, [replyRequests]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);

  function choose(next: RequestKind) {
    setKind(next);
    setChannel(next === 'call' ? 'call' : 'email');
    setContact('');
    setChecked(false);
    setError('');
  }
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
          : 'Please enter your phone number, including the country code, and confirm below.',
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
              ? channel === 'email'
                ? 'Please check your email address and try again.'
                : 'Please check your phone number and include + and the country code.'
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
  // Booked: the request form (and any open request) gives way to a plain confirmation.
  if (booked) {
    return (
      <section className={styles.section} aria-label="Your booking">
        <p className={styles.rqLabel} role="status">
          You&rsquo;re booked in with {first}.
        </p>
      </section>
    );
  }
  // Closed and nothing to report: no empty section or divider.
  if (!canAsk && !request) return null;

  // The entry point is the page's one "Ask {first} to get in touch" action (ReplyAction);
  // this section only reports what has happened to a request, and holds the sheet.
  const hasStatus = Boolean(pending) || Boolean(request);
  return (
    <section className={hasStatus ? styles.section : undefined} aria-label="Your request">
      {pending ? (
        <>
          <p className={styles.rqLabel} role="status">
            {first} has your request.
          </p>
          <button type="button" className={styles.rqLink} onClick={() => show(pending.kind)}>
            Update or cancel my request
          </button>
        </>
      ) : null}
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
        <div className={styles.rqGrip} aria-hidden="true" />
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className={styles.rqKicker} aria-hidden="true">
              <span className={styles.rqDot} />
              Follow-up
            </p>
            <h2 id="request-title" className={styles.rqTitle}>
              Ask {first} to get in touch
            </h2>
          </div>
          <button
            type="button"
            className={`${styles.rqLink} shrink-0`}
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
          <fieldset disabled={busy || Boolean(pending)} className="mt-4">
            <legend className={styles.rqLabel}>What would you like?</legend>
            <div className={styles.rqChoices}>
              {(['call', 'details'] as const).map((option) => (
                <button
                  type="button"
                  key={option}
                  aria-pressed={kind === option}
                  className={styles.rqChoice}
                  onClick={() => choose(option)}
                >
                  {option === 'call' ? `Ask ${first} to call me` : 'Send me the details'}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset disabled={busy} className="mt-4">
            <legend className={styles.rqLabel}>How would you like to hear from {first}?</legend>
            <div className={styles.rqChoices}>
              {requestChannels
                .filter((option) => (kind === 'call' ? option === 'call' : option !== 'call'))
                .map((option, index) => (
                  <button
                    type="button"
                    key={option}
                    aria-pressed={channel === option}
                    className={styles.rqChoice}
                    onClick={() => {
                      setChannel(option);
                      setChecked(false);
                      setError('');
                      if (option === 'email' || channel === 'email') setContact('');
                    }}
                  >
                    <span className={styles.rqNum} aria-hidden="true">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    {channelLabels[option]}
                  </button>
                ))}
            </div>
            <label htmlFor="request-contact" className={`${styles.rqLabel} mt-4 block`}>
              {channel === 'email' ? 'Email address' : 'Phone number'}
            </label>
            <input
              id="request-contact"
              className={styles.rqInput}
              type={channel === 'email' ? 'email' : 'tel'}
              autoComplete={channel === 'email' ? 'email' : 'tel'}
              placeholder={channel === 'email' ? undefined : '+ Country code and number'}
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
            <legend className={styles.rqLabel}>
              Best time <span className={styles.rqHint}>(optional)</span>
            </legend>
            <div className={styles.rqChips}>
              {(Object.keys(bestTimeLabels) as BestTime[]).map((time) => (
                <button
                  type="button"
                  key={time}
                  className={styles.rqChip}
                  aria-pressed={bestTime === time}
                  onClick={() => setBestTime(bestTime === time ? null : time)}
                >
                  {bestTimeLabels[time]}
                </button>
              ))}
            </div>
          </fieldset>
          <label className={styles.rqConsent} id="request-consent">
            <input
              type="checkbox"
              required
              disabled={busy}
              checked={checked}
              onChange={(event) => setChecked(event.target.checked)}
              className={styles.rqCheck}
            />
            <span>{requestConsent(first, channel)}</span>
          </label>
          {error ? (
            <p className="text-crit mt-2 text-sm" role="alert">
              {error}
            </p>
          ) : null}
          <button type="submit" className={styles.rqSubmit} disabled={busy}>
            <span className={styles.rqSubmitDot} aria-hidden="true" />
            {busy ? 'Saving…' : 'Send my request'}
          </button>
        </form>
        {pending ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void withdraw()}
            className={styles.rqLink}
          >
            Cancel my request
          </button>
        ) : null}
      </dialog>
    </section>
  );
}
