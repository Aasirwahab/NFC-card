import { buildLead } from '../lead-card';
import { LeadList } from './lead-list';
import type { BoardSession, EventSummary } from '@/lib/db/rep';
import { boardDateContext, boardTimestamp, relativeTime } from '@/lib/rep/board';
import { peopleStatus, shortAge, type PeopleChip, type PeopleLead } from '@/lib/rep/people';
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
  const dateContext = boardDateContext(now, timezone);
  const context = {
    eventNames: new Map(events.map(({ id, name }) => [id, name])),
    timezone: dateContext.timezone,
    formatTimestamp: boardTimestamp(dateContext),
    reviewBeforeLive,
    phoneOff,
    now,
  };
  const leads: PeopleLead[] = sessions.map((session) => {
    const lead = buildLead(session, context);
    return {
      id: lead.id,
      eventId: lead.eventId,
      group: lead.group,
      cardFree: !session.cards,
      name: lead.name,
      company: lead.company,
      initials: lead.initials,
      status: peopleStatus(lead.group, lead.status, !session.cards),
      age: shortAge(relativeTime(session.registered_at, now)),
      searchText: lead.searchText,
      note: session.memorable_info?.trim() || null,
      problems: session.problems,
      customProblems: session.custom_problems?.trim() || null,
      registeredAt: lead.registeredAt,
    };
  });
  const chip: PeopleChip = events.some(({ id }) => id === eventId) ? `event:${eventId}` : 'all';

  return (
    <section className={styles.board} aria-label="People">
      <div className={styles.boardHeader}>
        <h1 className={styles.pageTitle}>People</h1>
      </div>
      <LeadList
        key={chip}
        leads={leads}
        events={events.map(({ id, name, event_date }) => ({ id, name, eventDate: event_date }))}
        chip={chip}
      />
    </section>
  );
}
