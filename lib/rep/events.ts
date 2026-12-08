import { boardLeadState, needsAttention, type LeadStateSession } from './board';

export const eventPhases = ['Before', 'Live', 'Follow-up'] as const;

export function eventPhase(
  date: string | null,
  today: string,
): (typeof eventPhases)[number] | null {
  if (!date) return null;
  if (date > today) return 'Before';
  if (date < today) return 'Follow-up';
  return 'Live';
}

const eventDateFormatter = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

export function formatEventDate(date: string | null) {
  const timestamp = date ? Date.parse(date) : NaN;
  return Number.isFinite(timestamp) ? eventDateFormatter.format(timestamp) : 'No date set';
}

export function eventCounts(sessions: LeadStateSession[], reviewBeforeLive: boolean) {
  const counts = { met: sessions.length, live: 0, viewed: 0, booked: 0, needsYou: 0 };
  for (const session of sessions) {
    const state = boardLeadState(session, reviewBeforeLive);
    if (
      state.complete &&
      !state.held &&
      (state.edited || state.enrichment === 'completed' || state.enrichment === 'failed')
    )
      counts.live++;
    if (state.viewed) counts.viewed++;
    if (state.booked) counts.booked++;
    if (needsAttention(state)) counts.needsYou++;
  }
  return counts;
}
