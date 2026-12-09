import Link from 'next/link';
import type { CSSProperties } from 'react';
import { Check, ChevronDown, Mail, MessageCircle, Phone } from 'lucide-react';
import { emailHref, phoneHref } from '@/lib/landing/contact-links';
import { LeadList } from './lead-list';
import { printedCode } from '@/lib/cards/issue-batch';
import type { BoardSession, EventSummary } from '@/lib/db/rep';
import {
  boardFilters,
  boardDateContext,
  boardHref,
  boardLeadState,
  boardMatches,
  leadStatus,
  relativeTime,
  whatsappHref,
  type LeadState,
} from '@/lib/rep/board';
import { eventPhase, leadAttentionCounts } from '@/lib/rep/events';
import { LeadAttention } from '../lead-attention';
import styles from '../signal.module.css';

const graphemes = new Intl.Segmenter();

export function Board({
  sessions,
  events,
  eventId,
  filter,
  timezone,
  reviewBeforeLive,
  now,
}: {
  sessions: BoardSession[];
  events: EventSummary[];
  eventId?: string;
  filter?: string | string[];
  timezone: string;
  reviewBeforeLive: boolean;
  now: Date;
}) {
  const selected =
    boardFilters.find(({ key }) => key === filter)?.key ?? (filter === 'to-fix' ? 'to-fix' : 'all');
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
  const today = day.format(now);
  const currentHour = Number(hour.format(now));
  const eventDate = events.find(({ id }) => id === eventId)?.event_date;
  const eventLive = eventPhase(eventDate ?? null, dateContext.today) === 'Live';
  const hourly = Array<number>(24).fill(0);
  let metToday = 0;

  const leads = sessions.map((session) => {
    const registered = new Date(session.registered_at);
    if (Number.isFinite(registered.getTime()) && day.format(registered) === today) {
      metToday++;
      const slot = Number(hour.format(registered));
      hourly[slot] = (hourly[slot] ?? 0) + 1;
    }
    const state = boardLeadState(session, reviewBeforeLive);
    return { session, state };
  });
  const visible = leads.filter(({ state }) => boardMatches(selected, state));
  const attention = leadAttentionCounts(leads.map(({ state }) => state));
  const showing =
    boardFilters.find(({ key }) => key === selected)?.label ??
    (selected === 'to-fix' ? 'To fix' : 'All leads');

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
                <Link
                  href={boardHref(undefined, selected)}
                  aria-current={!eventId ? 'true' : undefined}
                >
                  All events
                </Link>
              </li>
              {events.map(({ id, name }) => (
                <li key={id}>
                  <Link
                    href={boardHref(id, selected)}
                    aria-current={id === eventId ? 'true' : undefined}
                  >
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

      <section className={`${styles.tile} ${styles.hero}`} aria-labelledby="people-met">
        <h2 id="people-met" className={styles.label}>
          01 Today · People met
        </h2>
        {eventLive ? <span className={styles.liveDot} role="img" aria-label="Event live" /> : null}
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

      <nav className={styles.filters} aria-label="Lead filters">
        {boardFilters.map(({ key, index, label }) => {
          const count = leads.filter(({ state }) => boardMatches(key, state)).length;
          return (
            <Link
              key={key}
              href={boardHref(eventId, selected === key ? 'all' : key)}
              aria-current={selected === key ? 'true' : undefined}
              className={styles.tile}
            >
              <span className={styles.label}>
                {index} {label}
              </span>
              <strong
                className={styles.number}
                style={{ '--count-digits': String(count).length } as CSSProperties}
              >
                {count}
              </strong>
              {selected === key ? <Check size={14} aria-hidden="true" /> : null}
            </Link>
          );
        })}
      </nav>

      <LeadList
        key={`${eventId ?? 'all'}:${selected}`}
        showing={showing}
        filtered={selected !== 'all'}
        controls={selected !== 'all' ? <Link href={boardHref(eventId)}>Show all</Link> : null}
        attention={
          <LeadAttention eventId={eventId} counts={attention} selected={selected === 'to-fix'} />
        }
        leads={visible.map(({ session, state }) => {
          const name =
            session.prospect_name?.trim() ||
            `Card ${session.cards ? printedCode(session.cards.code) : session.event_sequence_number}`;
          return {
            id: session.id,
            searchText: [name, session.prospect_company].join(' '),
            card: (
              <LeadCard
                session={session}
                name={name}
                state={state}
                now={now}
                event={eventNames.get(session.event_id)}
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
}: {
  session: BoardSession;
  name: string;
  state: LeadState;
  event?: string;
  now: Date;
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
  const repCall = phoneHref(session.prospect_phone);
  const call = repCall ?? phoneHref(session.prospect_submitted_phone);
  const whatsapp = whatsappHref(
    repCall ? session.prospect_phone : session.prospect_submitted_phone,
  );
  const email = emailHref(session.prospect_email) ?? emailHref(session.prospect_submitted_email);
  const status = leadStatus(state);
  const open = `/sessions/${session.id}/${state.complete && boardMatches('to-fix', state) ? 'preview' : 'edit'}`;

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
          <p className={styles.label}>
            {event ? <bdi className={styles.leadEvent}>{event}</bdi> : null}
            <time dateTime={session.registered_at}>{relativeTime(session.registered_at, now)}</time>
          </p>
        </div>
        <span className={styles.status} data-status={status}>
          {status}
        </span>
      </div>
      {session.problems?.length ? (
        <ul className={styles.problems} aria-label="Problems">
          {session.problems.map((problem, index) => (
            <li key={`${index}-${problem}`}>{problem}</li>
          ))}
        </ul>
      ) : null}
      {whatsapp || call || email ? (
        <div className={styles.leadActions}>
          {call ? (
            <a className={styles.call} href={call} aria-label={`Call ${name}`}>
              <Phone size={16} aria-hidden="true" /> Call
            </a>
          ) : null}
          {whatsapp ? (
            <a href={whatsapp} aria-label={`WhatsApp ${name}`}>
              <MessageCircle size={16} aria-hidden="true" /> WhatsApp
            </a>
          ) : null}
          {email ? (
            <a href={email} aria-label={`Email ${name}`}>
              <Mail size={16} aria-hidden="true" /> Email
            </a>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
