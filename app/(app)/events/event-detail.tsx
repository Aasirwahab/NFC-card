import type { CSSProperties } from 'react';
import { chartWindow, hourLabel } from '@/lib/rep/event-detail';
import styles from '../signal.module.css';

/** A 3 x 5 dot grid per digit: 1 is a lit dot. */
const DIGITS = [
  '111101101101111',
  '010110010010111',
  '111001111100111',
  '111001111001111',
  '101101111001001',
  '111100111001111',
  '111100111101111',
  '111001001001001',
  '111101111101111',
  '111101111001111',
];

/** The count as dot-matrix digits (at least two, "08"), readable as plain text. */
export function DotNumber({ value }: { value: number }) {
  const digits = String(Math.max(0, Math.trunc(value))).padStart(2, '0');
  return (
    <svg
      className={styles.dotNumber}
      viewBox={`0 0 ${digits.length * 4 - 1} 5`}
      role="img"
      aria-label={String(value)}
    >
      {[...digits].flatMap((digit, index) =>
        [...(DIGITS[Number(digit)] ?? '')].flatMap((on, cell) =>
          on === '1' ? (
            <rect
              key={`${index}-${cell}`}
              x={index * 4 + (cell % 3)}
              y={Math.floor(cell / 3)}
              width="0.86"
              height="0.86"
              rx="0.1"
            />
          ) : (
            []
          ),
        ),
      )}
    </svg>
  );
}

/**
 * The by-hour dot chart, drawn from the first hour someone was met to now (today) or the last
 * hour (any other day). The hourly counts are also its text.
 */
export function HourlyDots({
  hourly,
  currentHour,
}: {
  hourly: number[];
  /** The hour now in the rep's timezone, only when the chart is for today. */
  currentHour: number | null;
}) {
  const window = chartWindow(hourly, currentHour);
  if (!window) return null;
  const { from, to } = window;
  const hours = hourly.slice(from, to + 1);
  const peak = Math.max(5, ...hours);
  const summary = hours
    .flatMap((count, index) => (count ? [`${hourLabel(from + index)}, ${count} met`] : []))
    .join('; ');
  const endLabel = currentHour === null ? String(to).padStart(2, '0') : 'Now';
  const endHour = currentHour ?? to;

  return (
    <figure
      className={styles.chart}
      style={{ '--cols': String(hours.length) } as CSSProperties}
      aria-label={`By hour. ${summary || 'Nobody met yet'}.`}
    >
      <svg viewBox={`0 0 ${hours.length * 6} 40`} aria-hidden="true">
        {hours.map((count, index) => (
          <g key={from + index} data-current={from + index === currentHour}>
            <circle
              className={styles.hourTick}
              cx={index * 6 + 3}
              cy="37"
              r={from + index === currentHour ? 2.4 : 1.2}
            />
            {Array.from({ length: count ? Math.ceil((count * 5) / peak) : 0 }, (_, level) => (
              <circle key={level} cx={index * 6 + 3} cy={30 - level * 6} r="2.4" />
            ))}
          </g>
        ))}
      </svg>
      <div className={`${styles.chartAxis} ${styles.label}`} aria-hidden="true">
        <span>{String(from).padStart(2, '0')}</span>
        <span
          className={styles.chartNow}
          style={
            {
              '--hour-position': `${((endHour - from + 0.5) / hours.length) * 100}%`,
            } as CSSProperties
          }
        >
          {endLabel}
        </span>
      </div>
    </figure>
  );
}

/** Met, Page live, Viewed, Booked as bars of people. Booked is the success colour. */
export function FunnelBars({
  steps,
}: {
  steps: { label: string; value: number; booked?: boolean }[];
}) {
  const most = Math.max(1, ...steps.map(({ value }) => value));
  return (
    <ul className={styles.funnelBars}>
      {steps.map(({ label, value, booked }) => (
        <li key={label}>
          <span className={styles.funnelTrack} data-booked={booked} aria-hidden="true">
            <span style={{ height: `${(value / most) * 100}%` }} />
          </span>
          <span className={styles.number}>{value}</span>
          <span className={styles.label}>{label}</span>
        </li>
      ))}
    </ul>
  );
}
