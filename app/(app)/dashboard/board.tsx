import Link from 'next/link';
import { ArrowUpRight, Check, ChevronDown, Mail, MessageCircle, Phone } from 'lucide-react';
import { printedCode } from '@/lib/cards/issue-batch';
import { heldForReview } from '@/lib/domain/render-state';
import type { BoardSession, EventSummary } from '@/lib/db/rep';
import {
  boardFilters,
  boardMatches,
  leadStatus,
  relativeTime,
  whatsappHref,
  type BoardFilter,
  type LeadState,
} from '@/lib/rep/board';
import styles from '../signal.module.css';

function boardHref(eventId?: string, filter?: BoardFilter): string {
  const query = new URLSearchParams();
  query.set('event', eventId ?? 'all');
  if (filter && filter !== 'all') query.set('filter', filter);
  return `/dashboard?${query}`;
}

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
  const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: timezone });
  const hour = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    hourCycle: 'h23',
    timeZone: timezone,
  });
  const today = day.format(now);
  const hourly = Array<number>(24).fill(0);
  let metToday = 0;

  const leads = sessions.map((session) => {
    const registered = new Date(session.registered_at);
    if (day.format(registered) === today) {
      metToday++;
      const slot = Number(hour.format(registered));
      hourly[slot] = (hourly[slot] ?? 0) + 1;
    }
    const state: LeadState = {
      viewed: Boolean(session.first_viewed_at),
      booked: session.bookings.some(
        ({ status }) => status === 'confirmed' || status === 'rescheduled',
      ),
      complete: Boolean(session.details_completed_at),
      enrichment: session.enrichment_status,
      held: !session.has_rep_pitch && heldForReview(reviewBeforeLive, session),
      edited: session.has_rep_pitch,
    };
    return { session, state };
  });
  const visible = leads.filter(({ state }) => boardMatches(selected, state));
  const toFix = leads.filter(({ state }) => boardMatches('to-fix', state)).length;
  const missing = leads.filter(({ state }) => !state.complete).length;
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
        <div className={styles.heroBody}>
          <p className={styles.number}>{metToday}</p>
          {metToday > 0 ? <HourlyDots hourly={hourly} /> : null}
        </div>
      </section>

      <nav className={styles.filters} aria-label="Lead filters">
        {boardFilters.map(({ key, index, label }) => (
          <Link
            key={key}
            href={boardHref(eventId, selected === key ? 'all' : key)}
            aria-current={selected === key ? 'true' : undefined}
            className={styles.tile}
          >
            <span className={styles.label}>
              {index} {label}
            </span>
            <strong className={styles.number}>
              {leads.filter(({ state }) => boardMatches(key, state)).length}
            </strong>
            {selected === key ? <Check size={14} aria-hidden="true" /> : null}
          </Link>
        ))}
      </nav>

      {toFix > 0 ? (
        <Link
          className={styles.toFix}
          href={boardHref(eventId, selected === 'to-fix' ? 'all' : 'to-fix')}
          aria-current={selected === 'to-fix' ? 'true' : undefined}
        >
          <strong className={styles.label}>{toFix} to fix</strong>
          <span>
            {[
              missing ? `${missing} missing details` : '',
              toFix > missing
                ? `${toFix - missing} ${toFix - missing === 1 ? 'note' : 'notes'}`
                : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          <ArrowUpRight size={16} aria-hidden="true" />
        </Link>
      ) : null}

      <div className={styles.showing}>
        <h2 className={styles.label}>
          Showing: {showing} · {visible.length}
        </h2>
        {selected !== 'all' ? <Link href={boardHref(eventId)}>Show all</Link> : null}
      </div>
      {visible.map(({ session, state }) => (
        <LeadCard
          key={session.id}
          session={session}
          state={state}
          now={now}
          event={eventNames.get(session.event_id)}
        />
      ))}
      {visible.length === 0 && selected !== 'all' ? <p>No leads match this filter.</p> : null}
    </section>
  );
}

function HourlyDots({ hourly }: { hourly: number[] }) {
  const peak = Math.max(5, ...hourly);
  return (
    <figure className={styles.chart}>
      <svg
        viewBox="0 0 144 34"
        width="144"
        height="34"
        role="img"
        aria-label={hourly
          .flatMap((count, hour) =>
            count ? [`${String(hour).padStart(2, '0')}:00, ${count} met`] : [],
          )
          .join('; ')}
      >
        {hourly.map((count, hour) => (
          <g key={hour}>
            <circle cx={hour * 6 + 3} cy="32" r="1" fill="var(--color-ink-3)" />
            {Array.from({ length: count ? Math.ceil((count * 5) / peak) : 0 }, (_, level) => (
              <circle key={level} cx={hour * 6 + 3} cy={26 - level * 6} r="2" fill="currentColor" />
            ))}
          </g>
        ))}
      </svg>
      <figcaption className={styles.label}>By hour</figcaption>
    </figure>
  );
}

function LeadCard({
  session,
  state,
  event,
  now,
}: {
  session: BoardSession;
  state: LeadState;
  event?: string;
  now: Date;
}) {
  const name =
    session.prospect_name?.trim() ||
    `Card ${session.cards ? printedCode(session.cards.code) : session.event_sequence_number}`;
  const initials =
    session.prospect_name
      ?.trim()
      .split(/\s+/u)
      .slice(0, 2)
      .map((word) => Array.from(word)[0])
      .join('')
      .toLocaleUpperCase() || '–';
  const phone = session.prospect_phone?.trim() || session.prospect_submitted_phone?.trim() || null;
  const whatsapp = whatsappHref(phone);
  const email = session.prospect_email?.trim() || session.prospect_submitted_email?.trim();
  const warm = boardMatches('follow-up', state);
  const status = leadStatus(state);
  const open = `/sessions/${session.id}/${state.complete && boardMatches('to-fix', state) ? 'preview' : 'edit'}`;

  return (
    <article className={`${styles.tile} ${styles.lead}`}>
      <div className={styles.leadTop}>
        <span className={styles.avatar} aria-hidden="true">
          {initials}
        </span>
        <div className="min-w-0">
          <h3 className="font-semibold wrap-anywhere">{name}</h3>
          {session.prospect_company ? (
            <p className="wrap-anywhere">{session.prospect_company}</p>
          ) : null}
          <p className={styles.label}>
            {event ? `${event} · ` : ''}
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
      <div className={styles.leadActions}>
        {whatsapp && warm ? (
          <a
            className={styles.call}
            href={`tel:${phone?.startsWith('+') ? '+' : ''}${phone?.replace(/\D/g, '')}`}
            aria-label={`Call ${name}`}
          >
            <Phone size={16} aria-hidden="true" /> Call
          </a>
        ) : null}
        {whatsapp ? (
          <a href={whatsapp} aria-label={`WhatsApp ${name}`}>
            <MessageCircle size={16} aria-hidden="true" /> WhatsApp
          </a>
        ) : null}
        {email ? (
          <a href={`mailto:${encodeURIComponent(email)}`} aria-label={`Email ${name}`}>
            <Mail size={16} aria-hidden="true" /> Email
          </a>
        ) : null}
        <Link href={open} aria-label={`Open ${name}`}>
          <ArrowUpRight size={16} aria-hidden="true" /> Open
        </Link>
      </div>
    </article>
  );
}
