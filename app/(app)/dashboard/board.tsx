import Link from 'next/link';
import type { CSSProperties } from 'react';
import { ChevronDown } from 'lucide-react';
import { LeadContactActions } from '../lead-contact-actions';
import { LeadList } from './lead-list';
import { printedCode } from '@/lib/cards/issue-batch';
import type { BoardSession, EventSummary } from '@/lib/db/rep';
import {
  boardBookingStart,
  boardDateContext,
  boardHref,
  boardLeadState,
  boardTimestamp,
  leadGroup,
  leadStatus,
  leadTitle,
  nearestBoardEvent,
  relativeTime,
  requestAskLabels,
  askActionLabel,
  type LeadState,
} from '@/lib/rep/board';
import { eventPhase } from '@/lib/rep/events';
import { bestTimeLabels } from '@/lib/domain/prospect-requests-view';
import { askedCallLines } from '@/lib/rep/call-ask';
import styles from '../signal.module.css';

const graphemes = new Intl.Segmenter();

export function Board({
  sessions,
  events,
  eventId,
  timezone,
  reviewBeforeLive,
  phoneOff = false,
  now,
}: {
  sessions: BoardSession[];
  events: EventSummary[];
  eventId?: string;
  timezone: string;
  reviewBeforeLive: boolean;
  phoneOff?: boolean;
  now: Date;
}) {
  const eventNames = new Map(events.map(({ id, name }) => [id, name]));
  const dateContext = boardDateContext(now, timezone);
  const day = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeZone: dateContext.timezone,
  });
  const hour = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    hourCycle: 'h23',
    timeZone: dateContext.timezone,
  });
  const formatTimestamp = boardTimestamp(dateContext);
  const nowMs = now.getTime();
  const today = day.format(now);
  const currentHour = Number(hour.format(now));
  const current = nearestBoardEvent(events, dateContext.today);
  const eventDate = eventId
    ? events.find(({ id }) => id === eventId)?.event_date
    : current?.event_date;
  const earlierEvents = events
    .filter(
      (event) =>
        !eventId &&
        event.name !== 'Unsorted' &&
        event.event_date &&
        current?.event_date &&
        event.event_date < current.event_date,
    )
    .sort((a, b) => b.event_date!.localeCompare(a.event_date!));
  const eventLive = eventPhase(eventDate ?? null, dateContext.today) === 'Live';
  const hourly = Array<number>(24).fill(0);
  let metToday = 0;

  const leads = [...sessions].sort(
    (a, b) => Date.parse(b.registered_at) - Date.parse(a.registered_at),
  );
  for (const session of leads) {
    if (eventId && session.event_id !== eventId) continue;
    const registered = new Date(session.registered_at);
    if (Number.isFinite(registered.getTime()) && day.format(registered) === today) {
      metToday++;
      const slot = Number(hour.format(registered));
      hourly[slot] = (hourly[slot] ?? 0) + 1;
    }
  }

  return (
    <section className={styles.board} aria-label="Board">
      <div className={styles.boardHeader}>
        <h1 className="sr-only">Board</h1>
        {events.length ? (
          <details key={eventId ?? 'all'} className={styles.eventPicker}>
            <summary>
              <span>{eventNames.get(eventId ?? '') ?? 'All events'}</span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <ul>
              <li>
                <Link href={boardHref()} aria-current={!eventId ? 'true' : undefined}>
                  All events
                </Link>
              </li>
              {events.map(({ id, name }) => (
                <li key={id}>
                  <Link href={boardHref(id)} aria-current={id === eventId ? 'true' : undefined}>
                    {name}
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        ) : (
          <span className={styles.label}>Board</span>
        )}
        <time className={styles.label} dateTime={now.toISOString()}>
          {today}
        </time>
      </div>

      {metToday === 0 ? (
        <p className={`${styles.tile} ${styles.label} relative flex items-center justify-between`}>
          Today · 0 people met
          {eventLive ? (
            <span className={styles.liveDot} role="img" aria-label="Event live" />
          ) : null}
        </p>
      ) : (
        <section className={`${styles.tile} ${styles.hero}`} aria-labelledby="people-met">
          <h2 id="people-met" className={styles.label}>
            01 Today · People met
          </h2>
          {eventLive ? (
            <span className={styles.liveDot} role="img" aria-label="Event live" />
          ) : null}
          <div className={styles.heroCount}>
            <p
              className={styles.number}
              style={{ '--count-digits': String(metToday).length } as CSSProperties}
            >
              {metToday}
            </p>
          </div>
          <HourlyDots hourly={hourly} currentHour={currentHour} />
        </section>
      )}

      <LeadList
        key={eventId ?? 'all'}
        eventId={eventId}
        earlierEvents={earlierEvents}
        now={nowMs}
        leads={leads.map((session) => {
          const state = boardLeadState(session, reviewBeforeLive);
          const event = eventNames.get(session.event_id);
          const name = leadTitle(session, event, dateContext.timezone);
          const group = leadGroup(state, Boolean(session.openRequest), {
            cardFree: !session.cards,
          });
          const ask = group === 'reply-now' ? session.openRequest : null;
          const askedAt = Date.parse(ask?.created_at ?? '');
          const askTimestamp = Number.isFinite(askedAt) ? askedAt : undefined;
          const bookedAt = state.booked ? boardBookingStart(session.bookings, nowMs) : Infinity;
          return {
            id: session.id,
            eventId: session.event_id,
            group,
            askedAt: askTimestamp ?? Infinity,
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
            card: (
              <LeadCard
                session={session}
                name={name}
                state={state}
                now={now}
                event={event}
                ask={ask}
                phoneOff={phoneOff}
                askTime={askTimestamp === undefined ? undefined : formatTimestamp(askTimestamp)}
                bookingTime={Number.isFinite(bookedAt) ? formatTimestamp(bookedAt) : undefined}
              />
            ),
          };
        })}
      />
    </section>
  );
}

function HourlyDots({ hourly, currentHour }: { hourly: number[]; currentHour: number }) {
  const peak = Math.max(5, ...hourly);
  const summary = hourly
    .flatMap((count, hour) => (count ? [`${String(hour).padStart(2, '0')}:00, ${count} met`] : []))
    .join('; ');

  return (
    <figure className={styles.chart}>
      <figcaption className={styles.label}>
        By hour
        <span className="sr-only">
          {`. ${summary || 'No leads met today'}. Now ${String(currentHour).padStart(2, '0')}:00`}
        </span>
      </figcaption>
      <svg viewBox="0 0 144 40" width="144" height="40" aria-hidden="true">
        {hourly.map((count, hour) => (
          <g key={hour} data-current={hour === currentHour}>
            <circle
              className={styles.hourTick}
              cx={hour * 6 + 3}
              cy="37"
              r={hour === currentHour ? 2.4 : 1.2}
            />
            {Array.from({ length: count ? Math.ceil((count * 5) / peak) : 0 }, (_, level) => (
              <circle key={level} cx={hour * 6 + 3} cy={30 - level * 6} r="2.4" />
            ))}
          </g>
        ))}
      </svg>
      <div className={`${styles.chartAxis} ${styles.label}`} aria-hidden="true">
        <span
          className={styles.chartNow}
          style={
            {
              '--hour-position': `${((currentHour + 0.5) / hourly.length) * 100}%`,
            } as CSSProperties
          }
        >
          Now
        </span>
      </div>
    </figure>
  );
}

function LeadCard({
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
  const initials =
    session.prospect_name
      ?.trim()
      .split(/\s+/u)
      .slice(0, 2)
      .map((word) => {
        const [first] = graphemes.segment(word);
        return first?.segment;
      })
      .join('')
      .toLocaleUpperCase() || '–';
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
