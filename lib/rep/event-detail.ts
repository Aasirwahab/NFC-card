import { cardServesPage, pageAvailability } from '@/lib/domain/render-state';
import { boardDate } from './board';
import { leadProgress } from './lead-progress';

type CardRow = Parameters<typeof cardServesPage>[0];

/** The columns of one lead that decide its progress bar (`listEventCountSessions`). */
export type FunnelSession = Parameters<typeof pageAvailability>[0] & {
  card_id: string | null;
  cards: CardRow | null;
  first_viewed_at: string | null;
  bookings: { status: string }[];
};

/**
 * People, not percentages: how many leads reached each step of the lead progress bar. PURE.
 *
 * Each lead goes through `leadProgress` with the same inputs as its own screen (the card's
 * `cardServesPage`, the page's `pageAvailability`), so these counts can never disagree with the
 * bars. The step times are not needed here, only whether each step was reached.
 */
export function eventFunnel(sessions: FunnelSession[], reviewBeforeLive: boolean) {
  const funnel = { met: 0, live: 0, viewed: 0, booked: 0, cardFree: 0, held: 0 };
  for (const session of sessions) {
    const availability = pageAvailability(session, reviewBeforeLive);
    const cardOk = session.cards ? cardServesPage(session.cards) : false;
    const [met, live, viewed, booked] = leadProgress({
      registered_at: '',
      card_id: session.card_id,
      card_ok: cardOk,
      availability,
      enrichment_status: session.enrichment_status,
      enrichment_completed_at: null,
      rep_pitch: session.rep_pitch ?? null,
      rep_pitch_edited_at: null,
      pitch_approved_at: null,
      pitch_approved_revision: session.pitch_approved_revision,
      details_revision: session.details_revision,
      first_viewed_at: session.first_viewed_at,
      booking: session.bookings.some(
        ({ status }) => status === 'confirmed' || status === 'rescheduled',
      )
        ? { created_at: null }
        : null,
    });
    if (met?.reached) funnel.met++;
    if (live?.reached) funnel.live++;
    if (viewed?.reached) funnel.viewed++;
    if (booked?.reached) funnel.booked++;
    if (!session.card_id) funnel.cardFree++;
    else if (cardOk && availability === 'held') funnel.held++;
  }
  return funnel;
}

/** The funnel's footnotes: only what is true, in the rep's words. */
export function funnelNotes({ cardFree, held }: { cardFree: number; held: number }): string[] {
  const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);
  return [
    ...(cardFree
      ? [`${cardFree} card-free ${plural(cardFree, 'lead has', 'leads have')} no page yet.`]
      : []),
    ...(held ? [`${held} ${plural(held, 'page is', 'pages are')} held for your review.`] : []),
  ];
}

const clockHour = (timeZone: string) => {
  const options = { hour: '2-digit', hourCycle: 'h23', timeZone } as const;
  try {
    return new Intl.DateTimeFormat('en-GB', options);
  } catch {
    return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' });
  }
};

/**
 * How many people were met in each hour of the day, in the rep's timezone. With `onlyDay`
 * ("YYYY-MM-DD", from `boardDate`) only that day counts; otherwise every day is folded together.
 */
export function hourlyMet(registeredAt: string[], timeZone: string, onlyDay?: string): number[] {
  const hour = clockHour(timeZone);
  const hourly = Array<number>(24).fill(0);
  for (const iso of registeredAt) {
    const date = new Date(iso);
    if (!Number.isFinite(date.getTime())) continue;
    if (onlyDay && boardDate(date, timeZone) !== onlyDay) continue;
    const slot = Number(hour.format(date));
    hourly[slot] = (hourly[slot] ?? 0) + 1;
  }
  return hourly;
}

/** The hours the chart draws: first hour with someone met up to the last (or now), at least `min` wide. */
export function chartWindow(hourly: number[], nowHour: number | null, min = 6) {
  const first = hourly.findIndex((count) => count > 0);
  const lastMet = hourly.findLastIndex((count) => count > 0);
  if (first === -1 && nowHour === null) return null;
  let from = first === -1 ? (nowHour ?? 0) : first;
  let to = Math.max(lastMet, nowHour ?? lastMet);
  while (to - from + 1 < min && (to < 23 || from > 0)) {
    if (to < 23) to++;
    else from--;
  }
  return { from, to };
}

export const hourLabel = (hour: number) => `${String(hour).padStart(2, '0')}:00`;
