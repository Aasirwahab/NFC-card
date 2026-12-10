'use client';

import { useEffect, useRef } from 'react';
import styles from '@/app/ui-slice.module.css';
import Cal, { getCalApi } from '@calcom/embed-react';
import { useRouter } from 'next/navigation';
import { Video } from 'lucide-react';
import { SESSION_METADATA_KEY, type CalLink } from '@/lib/booking/link';
import { apiSend } from '@/lib/http/client';
import { scheduleBookingRefresh } from '@/lib/booking/refresh';
import { useCtaChain } from './cta-chain';
import { BOOK_MEETING_LABEL } from '@/lib/landing/cta';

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
  sessionId,
  prospectName,
  link,
  preview,
  first,
  booked,
}: {
  sessionId: string;
  prospectName: string | null;
  link: CalLink | null;
  preview: boolean;
  /** The rep's first name, for the confirmation. */
  first: string;
  /** The server shows a booking for this prospect: no way to book another. */
  booked: boolean;
}) {
  // Opened by this button, or by the next step offered after saving the contact.
  const { bookRequests } = useCtaChain();
  const open = bookRequests > 0;
  const calendar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) calendar.current?.scrollIntoView({ block: 'start' });
  }, [open]);

  // Once Cal.com confirms a booking, re-read the page: the server now knows it is booked,
  // so "You're booked in" replaces the form instead of the stale calendar.
  const router = useRouter();
  const bookedRef = useRef(booked);
  useEffect(() => {
    bookedRef.current = booked;
  }, [booked]);
  useEffect(() => {
    if (!open || preview || booked) return;
    let live = true;
    let cancel: (() => void) | undefined;
    void getCalApi()
      .then((cal) =>
        (cal as unknown as (...args: unknown[]) => void)('on', {
          action: 'bookingSuccessful',
          callback: () => {
            // The webhook can land after the embed's event: look a few times, then stop.
            if (live && !cancel)
              cancel = scheduleBookingRefresh(
                () => router.refresh(),
                () => bookedRef.current,
              );
          },
        }),
      )
      .catch(() => undefined);
    return () => {
      live = false;
      cancel?.();
    };
  }, [open, preview, booked, router]);

  if (preview && link) {
    return (
      <p className="text-ink-3 mt-3 text-[13px]">
        Their booking calendar opens here. It is off in your preview, so you cannot book yourself by
        mistake.
      </p>
    );
  }

  if (booked) {
    return (
      <p className="bg-ok-bg text-ok mt-4 rounded-lg px-3 py-2.5 text-sm font-medium" role="status">
        You&rsquo;re booked in with {first}.
      </p>
    );
  }

  if (!open || !link) return null;

  // parseBookingUrl limits the embed to Cal.com's cloud origins.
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

export function BookMeetingAction({ code }: { code: string }) {
  const { bookRequests, requestBook } = useCtaChain();
  if (bookRequests > 0) return null;

  return (
    <button
      id="page-action-book"
      type="button"
      onClick={() => {
        requestBook();
        // A count, not a gate: a failure here must never stop anyone booking.
        apiSend(`/api/landing/${code}/booking-opened`, 'POST').catch(() => {});
      }}
      className={`${styles.primaryAction} ${styles.bookAction}`}
    >
      <Video className="h-5 w-5" aria-hidden="true" />
      {BOOK_MEETING_LABEL}
    </button>
  );
}
