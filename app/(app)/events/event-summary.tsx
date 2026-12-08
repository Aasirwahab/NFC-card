import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { percent } from '@/lib/domain/event-results';
import { boardHref } from '@/lib/rep/board';
import { eventPhases, type eventCounts, type eventPhase } from '@/lib/rep/events';
import styles from '../signal.module.css';

export function EventPhaseBar({ phase }: { phase: ReturnType<typeof eventPhase> }) {
  if (!phase) return null;
  const current = eventPhases.indexOf(phase);

  return (
    <ol className={styles.phaseBar} aria-label="Event phase">
      {eventPhases.map((step, index) => (
        <li
          key={step}
          className={styles.label}
          data-reached={index <= current}
          data-live={phase === 'Live' && step === phase}
          aria-current={step === phase ? 'step' : undefined}
        >
          {step}
        </li>
      ))}
    </ol>
  );
}

export function EventCounts({
  counts,
  funnel = false,
}: {
  counts: ReturnType<typeof eventCounts>;
  funnel?: boolean;
}) {
  const steps = [
    { label: 'Met', value: counts.met },
    ...(funnel ? [{ label: 'Page live', value: counts.live }] : []),
    { label: 'Viewed', value: counts.viewed },
    { label: 'Booked', value: counts.booked },
  ];
  return (
    <dl className={`${styles.eventCounts} ${funnel ? styles.eventFunnel : ''}`}>
      {steps.map(({ label, value }) => {
        const share = percent(value, counts.met);
        return (
          <div key={label}>
            <dt className={styles.label}>{label}</dt>
            <dd className={styles.number}>{value}</dd>
            {funnel ? (
              <dd
                className={styles.funnelTrack}
                data-booked={label === 'Booked'}
                aria-hidden="true"
              >
                <span style={{ height: `${share ?? 0}%` }} />
              </dd>
            ) : null}
            {label !== 'Met' && share !== null ? (
              <dd className={styles.label}>{share}% of met</dd>
            ) : null}
          </div>
        );
      })}
    </dl>
  );
}

export function NeedsYouLink({ id, count }: { id: string; count: number }) {
  if (!count) return null;
  return (
    <Link href={boardHref(id, 'to-fix')} className={styles.toFix}>
      <span className={styles.checkBadge}>{count} to check</span>
      <ChevronRight size={18} aria-hidden="true" />
    </Link>
  );
}
