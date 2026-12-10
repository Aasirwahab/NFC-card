import Link from 'next/link';
import { ChevronDown } from 'lucide-react';
import { buildLead } from '../lead-card';
import { LeadList } from './lead-list';
import type { BoardSession, EventSummary } from '@/lib/db/rep';
import { boardDateContext, boardTimestamp, nearestBoardEvent, peopleHref } from '@/lib/rep/board';
import styles from '../signal.module.css';

export function People({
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
  const current = nearestBoardEvent(events, dateContext.today);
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
  const context = {
    eventNames,
    timezone: dateContext.timezone,
    formatTimestamp: boardTimestamp(dateContext),
    reviewBeforeLive,
    phoneOff,
    now,
  };
  const leads = [...sessions]
    .sort((a, b) => Date.parse(b.registered_at) - Date.parse(a.registered_at))
    .map((session) => buildLead(session, context));

  return (
    <section className={styles.board} aria-label="People">
      <div className={styles.boardHeader}>
        <h1 className={styles.pageTitle}>People</h1>
        {events.length ? (
          <details key={eventId ?? 'all'} className={styles.eventPicker}>
            <summary>
              <span>{eventNames.get(eventId ?? '') ?? 'All events'}</span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <ul>
              <li>
                <Link href={peopleHref()} aria-current={!eventId ? 'true' : undefined}>
                  All events
                </Link>
              </li>
              {events.map(({ id, name }) => (
                <li key={id}>
                  <Link href={peopleHref(id)} aria-current={id === eventId ? 'true' : undefined}>
                    {name}
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
      <LeadList
        key={eventId ?? 'all'}
        eventId={eventId}
        earlierEvents={earlierEvents}
        now={now.getTime()}
        leads={leads}
      />
    </section>
  );
}
