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
import { Check } from 'lucide-react';
import { replyLabel } from '@/lib/landing/cta';
import styles from '@/components/prospect-request.module.css';
import pageStyles from '@/app/ui-slice.module.css';
import { useCtaChain } from './cta-chain';
import { StickyAction } from './sticky-action';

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
  primary = false,
  footer,
  children,
}: {
  code: string;
  first: string;
  /** False once the conversation is closed (e.g. a booking): new requests would be refused. */
  canAsk?: boolean;
  primary?: boolean;
  footer: React.ReactNode;
  children?: React.ReactNode;
}) {
  const [request, setRequest] = useState<RequestStatus['request']>(null);
  const { bookRequests } = useCtaChain();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<RequestKind>('details');
  const [channel, setChannel] = useState<RequestChannel>('email');
  const [contact, setContact] = useState('');
  const [bestTime, setBestTime] = useState<BestTime | null>(null);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = request?.status === 'open' ? request : null;
  const pendingId = pending?.id;
  const askButton = useRef<HTMLButtonElement>(null);
  const withdrawButton = useRef<HTMLButtonElement>(null);
  const receiptTitle = useRef<HTMLHeadingElement>(null);
  const withdrawn = useRef(false);
  const path = `/api/landing/${encodeURIComponent(code)}/answers/request`;

  useEffect(() => {
    if (open || busy) return;
    function updateRequest({ request: next }: RequestStatus) {
      if (next?.status !== 'open' || next.id !== pendingId) setError('');
      setRequest(next);
    }
    if (pendingId) return pollRequests<RequestStatus>(path, updateRequest);
    let active = true;
    void apiGet<RequestStatus>(path)
      .then((state) => {
        if (active) updateRequest(state);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [path, open, busy, pendingId]);

  useEffect(() => {
    const sheet = dialog.current;
    if (open && sheet && !sheet.open) sheet.showModal();
    if (!open && sheet?.open) {
      sheet.close();
      if (!withdrawn.current) (pendingId ? withdrawButton : askButton).current?.focus();
    }
    if (open && pendingId) receiptTitle.current?.focus();
    if (withdrawn.current) {
      withdrawn.current = false;
      askButton.current?.focus();
    }
  }, [open, pendingId]);

  function choose(next: RequestKind) {
    setKind(next);
    setChannel(next === 'call' ? 'call' : 'email');
    setContact('');
    setChecked(false);
    setError('');
  }
  function show() {
    choose('details');
    setBestTime(null);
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
    if (!pending || busy) return;
    setBusy(true);
    setError('');
    try {
      const status = await apiSend<RequestStatus>(path, 'DELETE', { requestId: pending.id });
      withdrawn.current = true;
      setRequest(status.request);
      setOpen(false);
    } catch {
      setError('Could not withdraw just now. Please try again in a moment.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {request?.status === 'withdrawn' ? (
        <p className="text-ink-2 mt-2 text-sm" role="status">
          Your request was withdrawn.
        </p>
      ) : null}
      {request?.status === 'done' ? (
        <p className="text-ink-2 mt-2 text-sm" role="status">
          {first} marked your request complete.
        </p>
      ) : null}
      {footer}
      <StickyAction enabled={bookRequests === 0}>
        <div className={pageStyles.prospectBar}>
          {children}
          {pending ? (
            <div className={styles.sentStrip}>
              <p role="status">
                <Check size={16} aria-hidden="true" />
                <span>Request sent · {channelLabels[pending.channel]}</span>
              </p>
              <button
                ref={withdrawButton}
                type="button"
                disabled={busy}
                onClick={() => void withdraw()}
              >
                Withdraw
              </button>
            </div>
          ) : canAsk ? (
            <button
              ref={askButton}
              id="page-action-reply"
              type="button"
              aria-haspopup="dialog"
              className={primary ? pageStyles.primaryAction : styles.askAction}
              onClick={show}
            >
              {replyLabel(first)}
            </button>
          ) : null}
          {error && !open ? (
            <p className="text-crit mt-2 text-sm" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </StickyAction>
      <dialog
        ref={dialog}
        className={styles.sheet}
        aria-labelledby="request-title"
        onCancel={(event) => {
          event.preventDefault();
          if (!busy) setOpen(false);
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
            <h2 id="request-title" ref={receiptTitle} tabIndex={-1} className={styles.rqTitle}>
              {pending ? `Request sent to ${first}` : `How should ${first} reach you?`}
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
        {pending ? (
          <>
            <p className="mt-4">
              {pending.channel === 'call'
                ? `We’ve asked ${first} to call you.`
                : `We’ve asked ${first} to message you by ${channelLabels[pending.channel]}.`}
            </p>
            <p className="mt-2 text-sm">
              Only your choice, your{' '}
              {pending.channel === 'email' ? 'email address' : 'phone number'}
              {pending.best_time
                ? `, and your best time (${bestTimeLabels[pending.best_time]})`
                : ''}
              {' were sent.'}
            </p>
            {error ? (
              <p className="text-crit mt-2 text-sm" role="alert">
                {error}
              </p>
            ) : null}
            <button
              type="button"
              className={styles.rqSubmit}
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              Done
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void withdraw()}
              className={styles.rqLink}
            >
              Withdraw my request
            </button>
          </>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <fieldset disabled={busy} className="mt-4">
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
        )}
      </dialog>
    </>
  );
}
