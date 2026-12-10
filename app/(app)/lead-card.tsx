import Link from 'next/link';
import type { ReactNode } from 'react';
import { LeadContactActions } from './lead-contact-actions';
import { printedCode } from '@/lib/cards/issue-batch';
import type { BoardSession } from '@/lib/db/rep';
import {
  boardBookingStart,
  boardLeadState,
  leadGroup,
  leadStatus,
  leadTitle,
  relativeTime,
  requestAskLabels,
  askActionLabel,
  type LeadGroup,
  type LeadState,
} from '@/lib/rep/board';
import { bestTimeLabels } from '@/lib/domain/prospect-requests-view';
import { askedCallLines } from '@/lib/rep/call-ask';
import styles from './signal.module.css';

const graphemes = new Intl.Segmenter();

export function initialsOf(name: string | null | undefined): string {
  return (
    name
      ?.trim()
      .split(/\s+/u)
      .slice(0, 2)
      .map((word) => {
        const [first] = graphemes.segment(word);
        return first?.segment;
      })
      .join('')
      .toLocaleUpperCase() || '–'
  );
}

export type LeadContext = {
  eventNames: Map<string, string>;
  timezone: string;
  formatTimestamp: (timestamp: number) => string;
  reviewBeforeLive: boolean;
  phoneOff: boolean;
  now: Date;
};

/** One board session as the rows the lists need: its group, sort keys, search text and card. */
export function buildLead(session: BoardSession, ctx: LeadContext) {
  const nowMs = ctx.now.getTime();
  const state = boardLeadState(session, ctx.reviewBeforeLive);
  const event = ctx.eventNames.get(session.event_id);
  const name = leadTitle(session, event, ctx.timezone);
  const group: LeadGroup | null = leadGroup(state, Boolean(session.openRequest), {
    cardFree: !session.cards,
  });
  const ask = group === 'reply-now' ? session.openRequest : null;
  const askedAt = Date.parse(ask?.created_at ?? '');
  const askTimestamp = Number.isFinite(askedAt) ? askedAt : undefined;
  const bookedAt = state.booked ? boardBookingStart(session.bookings, nowMs) : Infinity;
  const card: ReactNode = (
    <LeadCard
      session={session}
      name={name}
      state={state}
      now={ctx.now}
      event={event}
      ask={ask}
      phoneOff={ctx.phoneOff}
      askTime={askTimestamp === undefined ? undefined : ctx.formatTimestamp(askTimestamp)}
      bookingTime={Number.isFinite(bookedAt) ? ctx.formatTimestamp(bookedAt) : undefined}
    />
  );
  return {
    id: session.id,
    eventId: session.event_id,
    group,
    name,
    state,
    company: session.prospect_company,
    initials: initialsOf(session.prospect_name),
    status: leadStatus(state, !session.cards),
    askedAt: askTimestamp ?? Infinity,
    registeredAt: Date.parse(session.registered_at),
    booked: state.booked,
    bookedAt,
    searchText: [
      name,
      session.prospect_company,
      session.custom_problems,
      session.memorable_info,
      ...session.problems,
      event,
      session.cards && printedCode(session.cards.code),
    ]
      .filter(Boolean)
      .join(' '),
    card,
  };
}

export function LeadCard({
  session,
  name,
  state,
  event,
  now,
  ask,
  askTime,
  phoneOff,
  bookingTime,
}: {
  session: BoardSession;
  name: string;
  state: LeadState;
  event?: string;
  now: Date;
  ask: BoardSession['openRequest'];
  askTime?: string;
  phoneOff?: boolean;
  bookingTime?: string;
}) {
  const initials = initialsOf(session.prospect_name);
  const status = leadStatus(state, !session.cards);
  const open = `/sessions/${session.id}/edit`;
  // With an ask, the event and age sit on one line below the ask; otherwise ("1 d ago") follows
  // the event on the same line, in its usual place.
  const eventLine = (
    <p className={styles.label}>
      {event ? (
        <>
          <bdi className={styles.leadEvent}>{event}</bdi> ·{' '}
        </>
      ) : null}
      <time dateTime={session.registered_at}>{relativeTime(session.registered_at, now)}</time>
    </p>
  );

  return (
    <article className={`${styles.tile} ${styles.lead}`}>
      <div className={styles.leadTop}>
        <span className={styles.avatar} aria-hidden="true">
          {initials}
        </span>
        <div className="min-w-0">
          <h3 className="font-semibold wrap-anywhere">
            <Link className={styles.openLead} href={open}>
              <bdi>{name}</bdi>
            </Link>
          </h3>
          {session.prospect_company ? (
            <p className="wrap-anywhere">
              <bdi>{session.prospect_company}</bdi>
            </p>
          ) : null}
          {ask ? null : eventLine}
          {ask ? (
            <>
              <p className={`${styles.label} ${styles.requestAsk}`}>
                {ask.channel === 'call' ? 'Asked to call' : requestAskLabels[ask.channel]} ·{' '}
                {askTime ? <time dateTime={ask.created_at}>{askTime}</time> : 'Unknown time'}
              </p>
              {ask.channel === 'call'
                ? askedCallLines({
                    bestTime: ask.best_time ? bestTimeLabels[ask.best_time] : null,
                    phoneOff: Boolean(phoneOff),
                    first: session.prospect_name?.trim().split(/\s+/)[0] || 'They',
                  }).map((line) => (
                    <p key={line} className={styles.label}>
                      {line}
                    </p>
                  ))
                : null}
            </>
          ) : status === 'Booked' && bookingTime ? (
            <p className={`${styles.label} ${styles.requestAsk}`}>Meeting · {bookingTime}</p>
          ) : null}
          {ask ? eventLine : null}
        </div>
        {!ask ? (
          <span className={styles.status} data-status={status}>
            {status}
          </span>
        ) : null}
      </div>
      {session.problems?.length ? (
        <ul className={styles.problems} aria-label="Problems">
          {session.problems.map((problem, index) => (
            <li key={`${index}-${problem}`}>{problem}</li>
          ))}
        </ul>
      ) : null}
      {ask ? (
        <Link className={`${styles.primary} mt-3 w-full`} href={open}>
          {askActionLabel(ask.channel, session.prospect_name?.trim().split(/\s+/)[0] || 'them')}
        </Link>
      ) : null}
      <LeadContactActions
        name={name}
        phone={session.prospect_phone}
        email={session.prospect_email}
        submittedPhone={session.prospect_submitted_phone}
        submittedEmail={session.prospect_submitted_email}
      />
    </article>
  );
}
