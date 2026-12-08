'use client';

import { useEffect, useRef, useState } from 'react';
import styles from '@/app/ui-slice.module.css';
import Cal, { getCalApi } from '@calcom/embed-react';
import { useRouter } from 'next/navigation';
import { CalendarDays } from 'lucide-react';
import { SESSION_METADATA_KEY, type CalLink } from '@/lib/booking/link';
import { apiSend } from '@/lib/http/client';
import { useCtaChain } from './cta-chain';
import { StickyAction } from './sticky-action';

/**
 * The booking calendar on the prospect page (spec §19.1).
 *
 * The rep's own Cal.com event, embedded — the calendar is never rebuilt. The
 * session id travels as booking metadata, which Cal.com returns in the webhook,
 * so the booking links back to this prospect.
 *
 * Hidden behind a button, so the embed script never costs the page its
 * two-second budget (§16), and so opening it can be counted ("clicked Book").
 */
export function Booking({
  code,
  sessionId,
  prospectName,
  link,
  label,
  preview,
}: {
  code: string;
  sessionId: string;
  prospectName: string | null;
  link: CalLink;
  /** The button text, e.g. "Book a 15-min call". */
  label: string;
  preview: boolean;
}) {
  const [clicked, setClicked] = useState(false);
  // Opened by this button, or by the next step offered after saving the contact.
  const { bookRequests } = useCtaChain();
  const open = clicked || bookRequests > 0;
  const calendar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) calendar.current?.scrollIntoView({ block: 'start' });
  }, [open]);

  // Once Cal.com confirms a booking, re-read the page: the server now knows it is booked,
  // so "You're booked in" replaces the form instead of the stale calendar.
  const router = useRouter();
  useEffect(() => {
    if (!open || preview) return;
    let live = true;
    void getCalApi()
      .then((cal) =>
        (cal as unknown as (...args: unknown[]) => void)('on', {
          action: 'bookingSuccessful',
          callback: () => {
            if (live) router.refresh();
          },
        }),
      )
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open, preview, router]);

  if (preview) {
    return (
      <p className="text-ink-3 mt-3 text-[13px]">
        Their booking calendar opens here. It is off in your preview, so you cannot book yourself by
        mistake.
      </p>
    );
  }

  if (!open) {
    return (
      <StickyAction>
        <button
          id="page-action-book"
          type="button"
          onClick={() => {
            setClicked(true);
            // A count, not a gate: a failure here must never stop anyone booking.
            apiSend(`/api/landing/${code}/booking-opened`, 'POST').catch(() => {});
          }}
          className={`${styles.primaryAction} mt-4`}
        >
          <CalendarDays className="h-4 w-4" aria-hidden="true" />
          {label}
        </button>
      </StickyAction>
    );
  }

  // parseBookingUrl only admits Cal.com's cloud origins, so the embed script is
  // always the library's own default (app.cal.com), never a rep-typed origin.
  return (
    <div
      ref={calendar}
      id="page-action-book"
      tabIndex={-1}
      className="border-line-soft -mx-2 mt-4 h-[36rem] scroll-mt-4 overflow-hidden rounded-lg border"
    >
      <Cal
        calLink={link.calLink}
        config={{
          [`metadata[${SESSION_METADATA_KEY}]`]: sessionId,
          ...(prospectName ? { name: prospectName } : {}),
          layout: 'month_view',
        }}
        style={{ width: '100%', height: '100%', overflow: 'scroll' }}
      />
    </div>
  );
}
