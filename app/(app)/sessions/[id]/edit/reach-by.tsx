'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, Share2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import signal from '../../../signal.module.css';
import { ApiError, apiSend } from '@/lib/http/client';
import { channelLabels, type RequestChannel } from '@/lib/domain/prospect-requests-view';
import { askedWarning, type ReachOption } from '@/lib/domain/reach-by';
import { CONNECTION_NOTE_MAX } from '@/lib/followup/draft';
import type { ReachTarget } from '@/lib/rep/reach';

const followupPath = (id: string, kind: 'sent' | 'met') =>
  `/api/sessions/${encodeURIComponent(id)}/followup/${kind}`;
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
 */
export function ReachBy({
  sessionId,
  first,
  initial,
  asked,
  options,
  targets,
  shareText,
  metInPerson,
}: {
  sessionId: string;
  first: string;
  initial: RequestChannel | null;
  asked: RequestChannel | null;
  options: ReachOption[];
  targets: Record<RequestChannel, ReachTarget>;
  shareText: string;
  metInPerson: boolean;
}) {
  const router = useRouter();
  const sheet = useRef<HTMLDialogElement>(null);
  const [channel, setChannel] = useState(initial);
  const [notes, setNotes] = useState<Partial<Record<RequestChannel, string>>>({});
  const [done, setDone] = useState<'copied' | 'opened' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [warn, setWarn] = useState(false);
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
    setChannel(next);
    setDone(null);
    setError('');
    try {
      await apiSend(`/api/sessions/${encodeURIComponent(sessionId)}/channel`, 'POST', {
        channel: next,
      });
    } catch {
      setError('Could not save this choice. It applies until you leave this screen.');
    }
  }

  async function copyThenOpen(url: string) {
    setError('');
    // The write starts inside the tap and the tab opens before we wait for it, so neither is
    // blocked as a popup or a clipboard call outside a user gesture.
    const copying = navigator.clipboard.writeText(text);
    window.open(url, '_blank', 'noopener,noreferrer');
    try {
      await copying;
      setDone('copied');
    } catch {
      setError('Could not copy. Select the text above and copy it yourself.');
    }
  }

  async function copyAgain() {
    try {
      await navigator.clipboard.writeText(text);
      setError('');
    } catch {
      setError('Could not copy. Select the text above and copy it yourself.');
    }
  }

  async function markSent(kind: 'sent' | 'met' = 'sent') {
    setBusy(true);
    setError('');
    try {
      await apiSend(followupPath(sessionId, kind), 'POST');
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.status === 409
          ? 'This follow-up is already closed.'
          : 'Could not save. Try again.',
      );
      setBusy(false);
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
  return (
    <section aria-label="Follow up" className="my-4 grid gap-3">
      {channel === 'linkedin' && link && !metInPerson ? (
        <div className="border-line bg-surface rounded-xl border p-4">
          <label
            htmlFor="reach-draft"
            className="text-ink-2 flex justify-between font-mono text-[11px] tracking-wide uppercase"
          >
            <span>LinkedIn draft</span>
            <span className={over ? 'text-crit' : undefined} aria-live="polite">
              {text.length} / {CONNECTION_NOTE_MAX}
            </span>
          </label>
          <textarea
            id="reach-draft"
            ref={draftBox}
            value={text}
            rows={3}
            onChange={(event) => setNotes({ ...notes, linkedin: event.target.value })}
            className="text-ink mt-2 w-full resize-none overflow-hidden bg-transparent text-base"
          />
          <p className="text-ink-3 font-mono text-[11px] uppercase">
            Connection notes: {CONNECTION_NOTE_MAX} characters
          </p>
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
        {metInPerson ? (
          <p role="status" className="text-ink py-2 text-center text-sm">
            Met in person. Nothing to send.
          </p>
        ) : (
          <>
            {done ? (
              <>
                <p role="status" className="text-ink text-sm">
                  {done === 'copied'
                    ? `Copied. Tap Mark as sent once you've sent it in ${channel ? channelLabels[channel] : 'the app'}.`
                    : `Opened. Tap Mark as sent once you've ${channel === 'call' ? 'called' : 'sent it'}.`}
                </p>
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
                    onClick={() => copyThenOpen(link)}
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
              ) : (
                <a
                  href={link}
                  onClick={() => setDone('opened')}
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
                <Button type="button" variant="secondary" className="flex-1" onClick={copyAgain}>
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
    </section>
  );
}
