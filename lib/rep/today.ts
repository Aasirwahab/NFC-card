import { activeBoardEvent, type LeadGroup } from '@/lib/rep/board';
import { eventPhase } from '@/lib/rep/events';

/** live: an event is on or starts tomorrow; over: its registration window is still open; quiet: no event. */
export type TodayMode = 'live' | 'over' | 'quiet';

export type TodayLead = {
  id: string;
  eventId: string;
  group: LeadGroup | null;
  /** An open ask, whatever group the lead is in (a booked lead can still ask for you). */
  asked?: boolean;
  askedAt: number;
  registeredAt: number;
};

export const JUST_MET_LIMIT = 3;
export const THIS_WEEK_LIMIT = 5;
const WEEK_MS = 7 * 86_400_000;

export function todayMode<T extends { name: string; event_date: string | null }>(
  events: T[],
  today: string,
): { mode: TodayMode; event?: T } {
  const event = activeBoardEvent(events, today);
  if (!event) return { mode: 'quiet' };
  return { mode: eventPhase(event.event_date, today) === 'Follow-up' ? 'over' : 'live', event };
}

/**
 * What Today shows. Reply now and Needs you always lead; the third list depends on the mode.
 * `isToday` says whether a lead was registered today in the rep's timezone.
 */
export function todaySections<T extends TodayLead>(
  leads: T[],
  {
    mode,
    eventId,
    now,
    isToday,
  }: {
    mode: TodayMode;
    eventId?: string;
    now: number;
    isToday: (lead: T) => boolean;
  },
) {
  const latest = [...leads].sort((a, b) => b.registeredAt - a.registeredAt);
  const replyNow = leads
    .filter((lead) => lead.asked || lead.group === 'reply-now')
    .sort((a, b) => (a.askedAt === b.askedAt ? 0 : a.askedAt < b.askedAt ? -1 : 1));
  const needsYou = leads
    .filter((lead) => lead.group === 'needs-you' && !lead.asked)
    .sort((a, b) => a.registeredAt - b.registeredAt);
  const shownAbove = new Set([...replyNow, ...needsYou].map((lead) => lead.id));
  const eventLeads = mode === 'quiet' ? [] : latest.filter((lead) => lead.eventId === eventId);
  const justMet =
    mode === 'live' ? eventLeads.filter((lead) => isToday(lead) && !shownAbove.has(lead.id)) : [];
  const thisWeek =
    mode === 'quiet'
      ? latest.filter((lead) => now - lead.registeredAt <= WEEK_MS && !shownAbove.has(lead.id))
      : [];
  return {
    replyNow,
    needsYou,
    metCount: eventLeads.length,
    justMet: { shown: justMet.slice(0, JUST_MET_LIMIT), total: justMet.length },
    thisWeek: { shown: thisWeek.slice(0, THIS_WEEK_LIMIT), total: thisWeek.length },
    allClear: !replyNow.length && !needsYou.length,
  };
}
