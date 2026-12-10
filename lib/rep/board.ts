import type { BoardSession } from '@/lib/db/rep';
import { hasConversation } from '@/lib/domain/pitch';
import { heldForReview } from '@/lib/domain/render-state';
export { whatsappHref } from '@/lib/landing/contact-links';

export type LeadState = {
  viewed: boolean;
  booked: boolean;
  complete: boolean;
  enrichment: string;
  held: boolean;
  edited: boolean;
  approved: boolean;
};

export type LeadStateSession = Pick<
  BoardSession,
  | 'first_viewed_at'
  | 'problems'
  | 'custom_problems'
  | 'enrichment_status'
  | 'has_rep_pitch'
  | 'details_revision'
  | 'pitch_approved_revision'
  | 'bookings'
>;

export function boardLeadState(session: LeadStateSession, reviewBeforeLive: boolean): LeadState {
  return {
    viewed: Boolean(session.first_viewed_at),
    booked: session.bookings.some(
      ({ status }) => status === 'confirmed' || status === 'rescheduled',
    ),
    complete: hasConversation(session),
    enrichment: session.enrichment_status,
    held: !session.has_rep_pitch && heldForReview(reviewBeforeLive, session),
    edited: session.has_rep_pitch,
    approved: session.pitch_approved_revision === session.details_revision,
  };
}

export function boardHref(eventId?: string): string {
  const query = new URLSearchParams({ event: eventId ?? 'all' });
  return `/dashboard?${query}`;
}

export function boardDate(now: Date, timeZone: string): string {
  return boardDateContext(now, timeZone).today;
}

export function boardDateContext(now: Date, timezone: string) {
  const options = {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  } as const;
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-CA', { ...options, timeZone: timezone });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    timezone = 'UTC';
    formatter = new Intl.DateTimeFormat('en-CA', { ...options, timeZone: timezone });
  }
  return { today: formatter.format(now), timezone };
}

export function needsAttention(lead: LeadState): boolean {
  return (
    !lead.complete ||
    (!lead.edited &&
      ((!lead.approved && lead.enrichment === 'failed') ||
        (lead.held && lead.enrichment === 'completed')))
  );
}

export const leadGroups = [
  { key: 'call-now', label: 'Call now' },
  { key: 'needs-you', label: 'Needs you' },
  { key: 'waiting', label: 'Waiting on them' },
  { key: 'hot', label: 'Hot' },
  { key: 'saved', label: 'Saved' },
] as const;

export type LeadGroup = (typeof leadGroups)[number]['key'];

export function leadGroup(
  lead: LeadState,
  hasReply: boolean,
  { cardFree = false, recentActivity = false } = {},
): LeadGroup | null {
  if (cardFree) return lead.complete ? 'saved' : 'needs-you';
  if (recentActivity || lead.booked) return 'call-now';
  if (hasReply || needsAttention(lead)) return 'needs-you';
  if (lead.viewed) return 'hot';
  if (
    !lead.held &&
    (lead.edited || lead.enrichment === 'completed' || lead.enrichment === 'failed')
  )
    return 'waiting';
  return null;
}

export function leadStatus(lead: LeadState, cardFree = false): string {
  if (!lead.complete) return 'Needs conversation';
  if (cardFree) return 'Saved';
  if (lead.booked) return 'Booked';
  if (lead.held && needsAttention(lead)) return 'Review note';
  if (!lead.edited && lead.enrichment === 'failed') return 'Safe note';
  if (lead.viewed) return 'Viewed';
  if (!lead.held && (lead.edited || lead.enrichment === 'completed')) return 'Page live';
  if (lead.enrichment === 'processing' || lead.enrichment === 'queued') return 'Writing note';
  return 'Met';
}

export function relativeTime(iso: string, now: Date): string {
  const elapsed = now.getTime() - Date.parse(iso);
  if (!Number.isFinite(elapsed)) return 'Unknown time';
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`;
  return `${Math.floor(minutes / 1440)} d ago`;
}

// Mirrors the date window and tie-breaks used when a new card is registered.
// Events already arrive in newest-created order.
export function activeBoardEvent<T extends { name: string; event_date: string | null }>(
  events: T[],
  today: string,
): T | undefined {
  const start = Date.parse(today);
  return events
    .flatMap((event) => {
      if (!event.event_date || event.name === 'Unsorted') return [];
      const offset = (Date.parse(event.event_date) - start) / 86_400_000;
      return offset >= -2 && offset <= 1 ? [{ event, offset }] : [];
    })
    .sort((a, b) => Math.abs(a.offset) - Math.abs(b.offset) || b.offset - a.offset)[0]?.event;
}

/** Outside the registration window, use the closest dated event for the archive cutoff. */
export function nearestBoardEvent<T extends { name: string; event_date: string | null }>(
  events: T[],
  today: string,
): T | undefined {
  const active = activeBoardEvent(events, today);
  if (active) return active;
  const date = Date.parse(today);
  return events
    .flatMap((event) => {
      const offset = Date.parse(event.event_date ?? '') - date;
      return event.name !== 'Unsorted' && Number.isFinite(offset) ? [{ event, offset }] : [];
    })
    .sort((a, b) => Math.abs(a.offset) - Math.abs(b.offset) || b.offset - a.offset)[0]?.event;
}

export function leadTitle(
  session: Pick<BoardSession, 'prospect_name' | 'problems' | 'registered_at'>,
  event: string | null | undefined,
  timeZone: string,
): string {
  const name = session.prospect_name?.trim();
  const problem = session.problems.find((value) => value.trim())?.trim();
  if (name) return name;
  if (problem) return problem;
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' });
  return `Met ${time.format(new Date(session.registered_at))} · ${event || 'Unsorted'}`;
}

export function boardActivity(session: BoardSession, now: Date) {
  const date = (value?: string | null) => Date.parse(value ?? '') || 0;
  const lastContact = Math.max(
    date(session.last_viewed_at),
    date(session.first_viewed_at),
    date(session.last_reply_at),
  );
  const lastBooking = Math.max(
    0,
    ...session.bookings
      .filter(({ status }) => status === 'confirmed' || status === 'rescheduled')
      .map(({ created_at }) => date(created_at)),
  );
  return {
    recent: lastContact >= now.getTime() - 86_400_000 && lastContact <= now.getTime(),
    timestamp: Math.max(lastContact, lastBooking),
  };
}
