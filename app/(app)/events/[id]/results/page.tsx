import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft, Download } from 'lucide-react';
import { requireRep } from '@/lib/db/server';
import { getEvent, getProfile, listEventCountSessions, listEvents } from '@/lib/db/rep';
import { activeBoardEvent, boardDate, peopleHref } from '@/lib/rep/board';
import { eventCounts, eventPhase, formatEventDate } from '@/lib/rep/events';
import {
  chartWindow,
  eventFunnel,
  funnelNotes,
  hourLabel,
  hourlyMet,
} from '@/lib/rep/event-detail';
import { isUuid } from '@/lib/domain/ids';
import { DotNumber, FunnelBars, HourlyDots } from '../../event-detail';
import { LeadAttention } from '../../../lead-attention';
import styles from '../../../signal.module.css';

export const metadata = { title: 'Event' };
export const dynamic = 'force-dynamic';

/**
 * One event in people: met, page live, viewed, booked, what still needs fixing, and the leads
 * as a CSV. Everything is counted from the leads themselves, by the same rules as each lead's
 * progress bar.
 */
export default async function EventDetailPage({ params }: PageProps<'/events/[id]/results'>) {
  const rep = await requireRep();
  const { id } = await params;
  if (!isUuid(id)) notFound();

  const [event, events, profile, sessions] = await Promise.all([
    getEvent(rep.userId, id),
    listEvents(rep.userId),
    getProfile(rep.userId),
    listEventCountSessions(rep.userId, id),
  ]);
  if (!event) notFound();

  const now = new Date();
  const timezone = profile?.timezone ?? 'UTC';
  const today = boardDate(now, timezone);
  const live = activeBoardEvent(events, today)?.id === id;
  const isToday = eventPhase(event.event_date, today) === 'Live';
  const funnel = eventFunnel(sessions, profile?.review_before_live ?? false);
  const { attention } = eventCounts(sessions, profile?.review_before_live ?? false);
  const hourly = hourlyMet(
    sessions.map((session) => session.registered_at),
    timezone,
    isToday ? today : undefined,
  );
  const currentHour = isToday
    ? Number(
        new Intl.DateTimeFormat('en-GB', {
          hour: '2-digit',
          hourCycle: 'h23',
          timeZone: timezone,
        }).format(now),
      )
    : null;
  const window = chartWindow(hourly, currentHour);
  const shown = isToday ? hourly.reduce((sum, count) => sum + count, 0) : funnel.met;
  const notes = funnelNotes(funnel);

  return (
    <div className={styles.signalScreen}>
      <header className={styles.detailHeader}>
        <Link href="/events" className={styles.cardControl} aria-label="Events">
          <ChevronLeft size={20} aria-hidden="true" />
        </Link>
        <div className="min-w-0">
          <h1 className={styles.screenTitle}>
            <bdi>{event.name}</bdi>
          </h1>
          {live ? null : <p className={styles.label}>{formatEventDate(event.event_date)}</p>}
        </div>
        {live ? (
          <span className={styles.activeEvent}>
            <span className={styles.stripDotLive} aria-hidden="true" /> Live
          </span>
        ) : null}
      </header>

      <section className={`${styles.tile} ${styles.hero}`} aria-labelledby="people-met">
        <h2 id="people-met" className={styles.label}>
          {isToday ? '01 Today · People met' : '01 People met'}
        </h2>
        {live ? <span className={styles.liveDot} role="img" aria-label="Event live" /> : null}
        <div className={styles.heroCount}>
          <DotNumber value={shown} />
        </div>
        <HourlyDots hourly={hourly} currentHour={currentHour} />
        <p className={`${styles.label} ${styles.tileFoot}`}>
          By hour{window ? ` · ${hourLabel(window.from)} to ${hourLabel(window.to)}` : ''}
        </p>
      </section>

      <section className={`${styles.tile} ${styles.funnel}`} aria-labelledby="funnel">
        <div className={styles.rowBetween}>
          <h2 id="funnel" className={styles.label}>
            02 Funnel
          </h2>
          <p className={styles.label}>People, not percentages</p>
        </div>
        <FunnelBars
          steps={[
            { label: 'Met', value: funnel.met },
            { label: 'Page live', value: funnel.live },
            { label: 'Viewed', value: funnel.viewed },
            { label: 'Booked', value: funnel.booked, booked: true },
          ]}
        />
        {notes.map((note) => (
          <p key={note} className={`${styles.tileFoot} ${styles.funnelNote}`}>
            {note}
          </p>
        ))}
      </section>

      <LeadAttention eventId={id} counts={attention} />

      <div className={styles.detailActions}>
        <Link href={peopleHref(id)}>View leads</Link>
        <a href={`/api/events/${id}/export`} data-primary="true">
          <Download size={18} aria-hidden="true" /> Export CSV
        </a>
      </div>
    </div>
  );
}
