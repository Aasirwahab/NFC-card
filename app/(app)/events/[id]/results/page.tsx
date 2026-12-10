import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireRep } from '@/lib/db/server';
import { resultsForEvent } from '@/lib/db/results';
import { percent } from '@/lib/domain/event-results';
import { buttonStyles } from '@/components/ui/button';
import { ChevronLeft, Download } from 'lucide-react';
import { getProfile, listEventCountSessions } from '@/lib/db/rep';
import { boardDate, peopleHref } from '@/lib/rep/board';
import { eventCounts, eventPhase, formatEventDate } from '@/lib/rep/events';
import { EventCounts, EventPhaseBar } from '../../event-summary';
import { LeadAttention } from '../../../lead-attention';
import styles from '../../../signal.module.css';
import { isUuid } from '@/lib/domain/ids';

export const metadata = { title: 'Event results' };
export const dynamic = 'force-dynamic';

/**
 * Pilot results for one event (§27, Phase 5b).
 *
 * The four pilot questions, answered from what the product already records: do
 * people open the card and when, which sticker they use, where prospects stop,
 * and whether the pitches are any good. Basic counts only (§6).
 */
export default async function EventResultsPage({ params }: PageProps<'/events/[id]/results'>) {
  const rep = await requireRep();
  const { id } = await params;
  if (!isUuid(id)) notFound();

  const loaded = await resultsForEvent(rep.userId, id);
  if (!loaded) notFound();
  const { event, results: r } = loaded;
  const [profile, sessions] = await Promise.all([
    getProfile(rep.userId),
    listEventCountSessions(rep.userId, id),
  ]);
  const counts = eventCounts(sessions, profile?.review_before_live ?? false);
  const phase = eventPhase(event.event_date, boardDate(new Date(), profile?.timezone ?? 'UTC'));

  return (
    <div className={styles.signalScreen}>
      <header>
        <Link href="/events" className={styles.cardControl}>
          <ChevronLeft size={16} aria-hidden="true" /> Events
        </Link>
        <h1 className={styles.screenTitle}>{event.name}</h1>
        <p className="text-ink-3 mt-1">{formatEventDate(event.event_date)}</p>
      </header>
      <EventPhaseBar phase={phase} />
      <section className={`${styles.tile} ${styles.eventCard}`} aria-labelledby="event-funnel">
        <h2 id="event-funnel" className={styles.label}>
          Results
        </h2>
        <EventCounts counts={counts} funnel />
        <LeadAttention eventId={id} counts={counts.attention} />
      </section>
      <div className="flex flex-wrap gap-2">
        <Link href={peopleHref(id)} className={buttonStyles({ variant: 'secondary' })}>
          All leads
        </Link>
        <a href={`/api/events/${id}/export`} className={buttonStyles()}>
          <Download size={18} aria-hidden="true" /> Export CSV
        </a>
      </div>

      {r.registered === 0 ? (
        <div className="border-line bg-surface mt-6 rounded-xl border border-dashed p-6 text-center">
          <p className="text-ink font-medium">No cards registered to this event yet</p>
          <p className="text-ink-2 mt-1.5 text-sm">
            Results appear here as soon as cards are registered and opened.
          </p>
        </div>
      ) : (
        <>
          <Section title="How they opened it">
            <Stat label="Tapped (NFC) or link" value={r.openedByNfc} of={r.opened} />
            <Stat label="Scanned the QR" value={r.openedByQr} of={r.opened} />
            <Stat label="Typical time to open" text={hours(r.medianHoursToOpen)} />
          </Section>

          <Section title="Your side">
            <Stat label="Details added" value={r.detailsAdded} of={r.registered} />
            <Stat label="Typical time to add details" text={hours(r.medianHoursToDetails)} />
            <Stat label="Pitches rated good" value={r.ratedUp} of={r.ratedUp + r.ratedDown} />
          </Section>

          <Section title="Research">
            <Stat label="Site you gave or confirmed" value={r.research.website} />
            <Stat label="From their work email" value={r.research.email} />
            <Stat label="Guessed, not confirmed" value={r.research.guess} />
            <Stat label="No site found" value={r.research.none} />
          </Section>

          <Section title="Engagement">
            <Stat label="Clicked book" value={r.clickedBook} />
            <Stat label="Asked the assistant" value={r.chatUsed} of={r.opened} />
            <Stat label="Tapped LinkedIn" value={r.linkedinClicks} of={r.opened} />
          </Section>

          {r.released + r.voided > 0 ? (
            <p className="text-ink-3 mt-6 text-[13px]">
              Not counted above: {r.released} released for another event, {r.voided} voided.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-2">
      <h2 className={styles.label}>{title}</h2>
      <dl className="border-line bg-surface mt-2.5 divide-y rounded-xl border">{children}</dl>
    </section>
  );
}

function Stat({
  label,
  value,
  of,
  text,
}: {
  label: string;
  value?: number;
  of?: number;
  text?: string;
}) {
  const share = value !== undefined && of !== undefined ? percent(value, of) : null;
  return (
    <div className="border-line flex items-baseline justify-between gap-3 px-3.5 py-2.5">
      <dt className="text-ink-2">{label}</dt>
      <dd className="text-ink font-medium tabular-nums">
        {text ?? value}
        {share !== null ? <span className="text-ink-3 ml-1.5 text-[12px]">{share}%</span> : null}
      </dd>
    </div>
  );
}

function hours(value: number | null): string {
  if (value === null) return '—';
  if (value < 1) return `${Math.max(1, Math.round(value * 60))} min`;
  if (value < 48) return `${Math.round(value)} h`;
  return `${Math.round(value / 24)} days`;
}
