'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, ChevronDown, Share2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import signal from '../../../signal.module.css';
import { ApiError, apiSend } from '@/lib/http/client';
import { recheckRequest } from '@/lib/browser/request-recheck';
import { channelLabels, type RequestChannel } from '@/lib/domain/prospect-requests-view';
import { askedWarning, followupPath, type ReachOption } from '@/lib/domain/reach-by';
import {
  nextHandoff,
  sentPromptBack,
  sentPromptNote,
  sentPromptTitle,
  type HandoffPhase,
  type PageEvent,
} from '@/lib/domain/sent-prompt';
import { CONNECTION_NOTE_MAX } from '@/lib/followup/draft';
import type { ReachTarget } from '@/lib/rep/reach';

const MANUAL_COPY = 'Could not copy. Select the text above and copy it yourself.';
const actionLabel: Record<RequestChannel, string> = {
  linkedin: 'Copy draft & open LinkedIn',
  whatsapp: 'Open WhatsApp',
  email: 'Open email',
  call: 'Call',
  text: 'Open Text',
};

/**
 * One lead's follow-up: the channel (the prospect's ask, else the rep's choice for this lead,
 * else the rep's first channel), one main action for it, and a sheet to change it. Nothing here
 * sends anything or marks anything sent by itself: the rep sends by hand, then taps Mark as sent.
 *
 * The channel comes from the server's current answer (`initial`) unless the rep chose one for
 * THIS ask; a new or replaced ask (a different request id) clears the choice and the action state.
 */
export function ReachBy({
  sessionId,
  first,
  initial,
  request,
  options,
  targets,
  shareText,
  metInPerson,
  chips = [],
}: {
  sessionId: string;
  first: string;
  initial: RequestChannel | null;
  /** The prospect's open ask, if any: its id is what the rep's actions are checked against. */
  request: { id: string; channel: RequestChannel; contact: string } | null;
  options: ReachOption[];
  targets: Record<RequestChannel, ReachTarget>;
  shareText: string;
  metInPerson: boolean;
  /** What they raised, shown under the draft. */
  chips?: string[];
}) {
  const router = useRouter();
  const sheet = useRef<HTMLDialogElement>(null);
  const sentSheet = useRef<HTMLDialogElement>(null);
  // Where the hand-off to another app has got to; see lib/domain/sent-prompt.
  const phase = useRef<HandoffPhase>('idle');
  const asked = request?.channel ?? null;
  const requestKey = request?.id ?? '';
  const [override, setOverride] = useState<{ key: string; channel: RequestChannel } | null>(null);
  const channel = override?.key === requestKey ? override.channel : initial;
  // Saves of the choice run one after another, so the last tap is the one that is stored.
  const saves = useRef<Promise<unknown>>(Promise.resolve());
  // The request id the rep marked sent for ('' = no ask). Kept past the ask closing, so the
  // confirmation shows after the refresh; a different ask hides it.
  const [sent, setSent] = useState<string | null>(null);
  const [notes, setNotes] = useState<Partial<Record<RequestChannel, string>>>({});
  // What the rep has done, keyed to the ask and channel it was done for: a late answer for an
  // earlier ask or channel can never arm Mark as sent for the current one.
  const [doneFor, setDoneFor] = useState<{ key: string; kind: 'copied' | 'opened' } | null>(null);
  const actionKey = `${requestKey}|${channel ?? ''}`;
  const done = doneFor?.key === actionKey ? doneFor.kind : null;
  // Pending actions belong to the token they started under. It moves on when the lead, ask or
  // channel changes and when the dock unmounts, so an abandoned action can never copy or navigate.
  const token = useRef(0);
  // Layout effect: the token moves on as the change commits, before any late answer can act.
  useLayoutEffect(() => {
    token.current += 1;
    phase.current = 'idle';
    return () => {
      token.current += 1;
    };
  }, [sessionId, actionKey]);
  // Coming back from the other app asks "Did you send it?", once per hand-off.
  useEffect(() => {
    const onVisibility = () => {
      const event: PageEvent = document.visibilityState === 'visible' ? 'visible' : 'hidden';
      const next = nextHandoff(phase.current, event);
      phase.current = next.phase;
      if (next.ask) setPromptFor(actionKey);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [actionKey]);
  // The save in flight, by operation id: it clears when that save settles, whatever the channel.
  const [busyOp, setBusyOp] = useState<number | null>(null);
  const busy = busyOp !== null;
  const ops = useRef(0);
  const [error, setError] = useState('');
  const [warn, setWarn] = useState(false);
  const [seenKey, setSeenKey] = useState(requestKey);
  if (seenKey !== requestKey) {
    setSeenKey(requestKey);
    setDoneFor(null);
    setNotes({});
    setBusyOp(null);
    setWarn(false);
    setError('');
  }
  // The "Did you send it?" sheet is open for this ask and channel (null = closed). Last state hook.
  const [promptFor, setPromptFor] = useState<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const draftBox = useRef<HTMLTextAreaElement>(null);

  // The bar is fixed to the bottom: tell the page its height so nothing hides behind it and the
  // Save bar sits just above it.
  useEffect(() => {
    const el = bar.current;
    const host = el?.closest<HTMLElement>('[data-reach-host]');
    if (!el || !host) return;
    const observer = new ResizeObserver(() =>
      host.style.setProperty('--reach-bar-height', `${el.offsetHeight}px`),
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      host.style.removeProperty('--reach-bar-height');
    };
  }, []);

  const target = channel ? targets[channel] : null;
  const text = channel ? (notes[channel] ?? target?.text ?? '') : '';
  const over = channel === 'linkedin' && text.length > CONNECTION_NOTE_MAX;

  // The draft box grows to show all of its text, so nothing is clipped at 320px.
  useEffect(() => {
    const box = draftBox.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight}px`;
  }, [text, channel]);

  async function choose(next: RequestChannel) {
    // The warning only shows once the rep picks something other than what they asked for.
    const other = asked !== null && next !== asked;
    setWarn(other);
    if (!other) sheet.current?.close();
    if (next === channel) return;
    setOverride({ key: requestKey, channel: next });
    setDoneFor(null);
    setError('');
    saves.current = saves.current
      .then(() =>
        apiSend(`/api/sessions/${encodeURIComponent(sessionId)}/channel`, 'POST', {
          channel: next,
        }),
      )
      .then(
        () => undefined,
        () => setError('Could not save this choice. It applies until you leave this screen.'),
      );
  }

  /**
   * The ask on screen may have been withdrawn or replaced since it was drawn. Before opening
   * anything for it, check that this exact request is still open; if not, refresh instead. False
   * also when the dock has moved to another ask or channel meanwhile (nothing is touched then).
   * A confirmed request has the same contact the destination was built from (the check compares
   * it), so the destination used is the verified one.
   */
  async function stillOpen(live: () => boolean): Promise<boolean> {
    try {
      if (request && !(await recheckRequest({ ...request, sessionId }))) {
        if (!live()) return false;
        setError('This request has changed or was cancelled. Refreshing.');
        router.refresh();
        return false;
      }
    } catch {
      if (live()) setError('Could not check this request. Please try again in a moment.');
      return false;
    }
    return live();
  }

  /** A pending action's view of "still current": checked right before every write or navigation. */
  function start() {
    const started = token.current;
    const captured = actionKey;
    return { captured, live: () => token.current === started };
  }

  async function openLink(href: string) {
    const { captured, live } = start();
    setError('');
    if (!(await stillOpen(live)) || !live()) return;
    setDoneFor({ key: captured, kind: 'opened' });
    phase.current = nextHandoff(phase.current, 'handoff').phase;
    // Verified: from here a failed launch is retried with a plain link, tapped by the rep.
    window.location.href = href;
  }

  async function copyThenOpen(url: string) {
    const { captured, live } = start();
    setError('');
    if (over) return;
    // Nothing is copied or opened until the ask is confirmed still open. If the browser needs a
    // fresh tap for the clipboard or the tab, the message says so and the link below is that tap.
    if (!(await stillOpen(live))) return;
    const copied = await copyText(text, live);
    if (!live()) return;
    window.open(url, '_blank', 'noopener,noreferrer');
    phase.current = nextHandoff(phase.current, 'handoff').phase;
    setDoneFor({ key: captured, kind: copied ? 'copied' : 'opened' });
    if (!copied) setError(MANUAL_COPY);
  }

  /** Clipboard access can be missing or refused: never let it throw out of a tap. */
  async function copyText(value: string, live: () => boolean): Promise<boolean> {
    if (!live()) return false;
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      return false;
    }
  }

  async function copyAgain() {
    const { live } = start();
    if (over) return;
    if (!(await stillOpen(live))) return;
    const copied = await copyText(text, live);
    if (live()) setError(copied ? '' : MANUAL_COPY);
  }

  async function markSent(kind: 'sent' | 'met' = 'sent') {
    // The ask this tap was made for: the request and the confirmation both use it.
    const { live } = start();
    const requestId = request?.id ?? null;
    const key = requestKey;
    const op = ++ops.current;
    setBusyOp(op);
    setError('');
    try {
      // Sent with an open ask completes that exact request (under the session lock); met in
      // person, and a send nobody asked for, use the follow-up endpoints.
      await apiSend(followupPath(sessionId, kind, requestId), 'POST');
      if (kind === 'sent') setSent(key);
      router.refresh();
    } catch (caught) {
      const status = caught instanceof ApiError ? caught.status : 0;
      if (status === 404 && requestId) router.refresh();
      if (!live()) return;
      setError(
        status === 409
          ? 'This follow-up is already closed.'
          : status === 404 && requestId
            ? 'This request has changed or was cancelled. Refreshing.'
            : 'Could not save. Try again.',
      );
    } finally {
      setBusyOp((now) => (now === op ? null : now));
    }
  }

  async function share() {
    sheet.current?.close();
    try {
      if (navigator.share) await navigator.share({ text: shareText });
      else await navigator.clipboard.writeText(shareText);
    } catch {
      /* The rep closed the share sheet: nothing to report. */
    }
  }

  const link = target?.href;
  const askSent = promptFor !== null && promptFor === actionKey && sent === null;
  useEffect(() => {
    const dialog = sentSheet.current;
    if (!dialog) return;
    if (askSent && !dialog.open) dialog.showModal();
    if (!askSent && dialog.open) dialog.close();
  }, [askSent]);
  // Met in person with nothing asked: nothing to send. An open ask still gets its action.
  const idle = metInPerson && !request;
  const showSent = sent !== null && (sent === requestKey || requestKey === '');
  return (
    <section aria-label="Follow up" className="my-4 grid gap-3">
      {!idle && channel && target?.text ? (
        <div className="border-line bg-surface rounded-xl border p-4">
          <label
            htmlFor="reach-draft"
            className="text-ink-2 flex justify-between gap-2 font-mono text-[11px] tracking-wide uppercase"
          >
            <span>Draft message · from what they see</span>
            {channel === 'linkedin' ? (
              <span className={over ? 'text-crit' : undefined} aria-live="polite">
                {text.length} / {CONNECTION_NOTE_MAX}
              </span>
            ) : null}
          </label>
          {channel === 'linkedin' && link ? (
            <>
              <textarea
                id="reach-draft"
                ref={draftBox}
                dir="auto"
                value={text}
                rows={3}
                onChange={(event) => setNotes({ ...notes, linkedin: event.target.value })}
                className="text-ink mt-2 w-full resize-none overflow-hidden bg-transparent text-base"
              />
              <p className="text-ink-3 font-mono text-[11px] uppercase">
                Connection notes: {CONNECTION_NOTE_MAX} characters
              </p>
            </>
          ) : (
            <p
              id="reach-draft"
              dir="auto"
              className="text-ink mt-2 text-base wrap-anywhere whitespace-pre-wrap"
            >
              {target.text}
            </p>
          )}
          {chips.length ? (
            <ul className="mt-3 flex flex-wrap gap-2" aria-label="What they raised">
              {chips.map((chip) => (
                <li
                  key={chip}
                  dir="auto"
                  className="bg-surface-2 text-ink rounded-lg px-3 py-2 text-sm wrap-anywhere"
                >
                  {chip}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-crit text-sm">
          {error}
        </p>
      ) : null}

      <div
        ref={bar}
        className="fixed inset-x-0 bottom-0 z-10 grid gap-2 border-t border-[var(--signal-hair)] bg-[var(--signal-ground)] px-[var(--signal-gutter)] pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))]"
      >
        {idle ? (
          <p role="status" className="text-ink py-2 text-center text-sm">
            {showSent ? 'Marked as sent. Met in person.' : 'Met in person. Nothing to send.'}
          </p>
        ) : (
          <>
            {showSent ? (
              <p role="status" className="text-ink text-sm">
                Marked as sent{request ? `. ${first} will see you replied` : ''}.
              </p>
            ) : done ? (
              <>
                <p role="status" className="text-ink text-sm">
                  {done === 'copied'
                    ? `Copied. Tap Mark as sent once you've sent it in ${channel ? channelLabels[channel] : 'the app'}.`
                    : `Sent you to ${channel ? channelLabels[channel] : 'the app'}. Did it open? Try again below. Tap Mark as sent once you've ${channel === 'call' ? 'called' : 'sent it'}.`}
                </p>
                {link ? (
                  // Verified at launch, so this is a plain link the rep taps: it navigates in the
                  // tap itself and keeps the browser's activation.
                  <a
                    href={link}
                    {...(channel === 'linkedin'
                      ? { target: '_blank', rel: 'noopener noreferrer' }
                      : {})}
                    onClick={() => {
                      phase.current = nextHandoff(phase.current, 'handoff').phase;
                    }}
                    className="text-ink-2 inline-flex min-h-11 items-center text-sm underline"
                  >
                    Did it open? Try again.
                  </a>
                ) : null}
                <button
                  type="button"
                  className={`${signal.primary} w-full`}
                  disabled={busy}
                  onClick={() => markSent()}
                >
                  {busy ? 'Saving…' : 'Mark as sent'}
                </button>
              </>
            ) : channel && link ? (
              channel === 'linkedin' ? (
                <>
                  <button
                    type="button"
                    className={`${signal.primary} w-full`}
                    disabled={over}
                    onClick={() => void copyThenOpen(link)}
                  >
                    {actionLabel.linkedin}
                  </button>
                  <p className="text-ink-2 text-center text-sm">
                    {target?.search
                      ? 'No profile link yet, so this opens a LinkedIn search for their name. '
                      : ''}
                    You paste it into LinkedIn and send it yourself.
                  </p>
                </>
              ) : request ? (
                <button
                  type="button"
                  className={`${signal.primary} w-full`}
                  onClick={() => void openLink(link)}
                >
                  {actionLabel[channel]}
                  {first !== 'They' && channel === 'call' ? ` ${first}` : ''}
                </button>
              ) : (
                <a
                  href={link}
                  onClick={() => {
                    phase.current = nextHandoff(phase.current, 'handoff').phase;
                    setDoneFor({ key: actionKey, kind: 'opened' });
                  }}
                  className={`${signal.primary} w-full`}
                >
                  {actionLabel[channel]}
                  {first !== 'They' && channel === 'call' ? ` ${first}` : ''}
                </a>
              )
            ) : channel ? (
              <p className="text-ink-2 text-sm">
                There is no {channelLabels[channel]} detail for {first} yet. Pick another way below.
              </p>
            ) : null}
            <div className="flex gap-2">
              {done === 'copied' ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="flex-1"
                  disabled={over}
                  onClick={() => void copyAgain()}
                >
                  Copy again
                </Button>
              ) : null}
              <Button
                type="button"
                variant="secondary"
                className="min-w-0 flex-1"
                aria-haspopup="dialog"
                onClick={() => {
                  setWarn(false);
                  sheet.current?.showModal();
                }}
              >
                Reach by
                {done === 'copied' ? '' : `: ${channel ? channelLabels[channel] : 'Choose'}`}
                <ChevronDown size={16} aria-hidden="true" />
              </Button>
            </div>
          </>
        )}
      </div>

      <dialog
        ref={sheet}
        aria-labelledby="reach-title"
        className="bg-surface text-ink m-0 mt-auto w-full max-w-none rounded-t-2xl p-5 backdrop:bg-black/60"
      >
        <div className="flex items-center justify-between">
          <h2 id="reach-title" className="text-lg font-semibold">
            Reach {first === 'They' ? 'them' : first} by
          </h2>
          <button
            type="button"
            aria-label="Close"
            className="flex size-11 items-center justify-center"
            onClick={() => sheet.current?.close()}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <p className="text-ink-2 text-sm">Changes this lead only.</p>
        <div role="radiogroup" aria-label="Reach by" className="mt-3 grid gap-2">
          {options.map((option) => (
            <label
              key={option.channel}
              className="border-line has-[:checked]:border-ink flex min-h-14 items-center gap-3 rounded-xl border px-4 py-2"
            >
              <input
                type="radio"
                name="reach-by"
                className="accent-ink"
                checked={option.channel === channel}
                onChange={() => void choose(option.channel)}
              />
              <span>
                <span className="block font-semibold">{option.label}</span>
                {option.askedNote ? (
                  <span className="text-ink-2 block text-sm">{option.askedNote}</span>
                ) : null}
              </span>
            </label>
          ))}
        </div>
        {asked ? (
          <p
            role={warn ? 'status' : undefined}
            className="border-line text-ink-2 mt-3 rounded-xl border p-3 text-sm"
          >
            {askedWarning(first, asked)}
          </p>
        ) : null}
        <button
          type="button"
          onClick={() => void share()}
          className="border-line mt-3 flex min-h-14 w-full items-center gap-3 border-t py-2 text-left"
        >
          <Share2 size={20} aria-hidden="true" />
          <span>
            <span className="block font-semibold">Share another way…</span>
            <span className="text-ink-2 block text-sm">Opens your phone’s share sheet</span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            sheet.current?.close();
            void markSent('met');
          }}
          className="border-line flex min-h-14 w-full items-center gap-3 border-t py-2 text-left"
        >
          <span aria-hidden="true" className="w-5 text-center">
            ✓
          </span>
          <span>
            <span className="block font-semibold">Mark as met in person</span>
            <span className="text-ink-2 block text-sm">Nothing to send</span>
          </span>
        </button>
      </dialog>

      <dialog
        ref={sentSheet}
        aria-labelledby="sent-title"
        onClose={() => setPromptFor(null)}
        className="bg-surface text-ink m-0 mt-auto w-full max-w-none rounded-t-2xl p-5 backdrop:bg-black/60"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 id="sent-title" className="text-xl font-semibold" dir="auto">
              {sentPromptTitle(first)}
            </h2>
            <p className="text-ink-2 text-sm">{sentPromptBack(channel)}</p>
          </div>
          <button
            type="button"
            aria-label="Close"
            className="flex size-11 shrink-0 items-center justify-center"
            onClick={() => sentSheet.current?.close()}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="secondary"
            className="min-h-14"
            onClick={() => sentSheet.current?.close()}
          >
            Not yet
          </Button>
          <button
            type="button"
            className={signal.primary}
            disabled={busy}
            onClick={() => {
              sentSheet.current?.close();
              void markSent('sent');
            }}
          >
            <Check size={18} aria-hidden="true" />
            Sent
          </button>
        </div>
        <p className="text-ink-2 mt-3 text-sm" dir="auto">
          {sentPromptNote(first)}
        </p>
      </dialog>
    </section>
  );
}
