import type { BoardSession } from '@/lib/db/rep';
import { heldForReview } from '@/lib/domain/render-state';
import { phoneHref } from '@/lib/landing/contact-links';

export const boardFilters = [
  { key: 'follow-up', index: '02', label: 'Follow up' },
  { key: 'viewed', index: '03', label: 'Viewed' },
  { key: 'booked', index: '04', label: 'Booked' },
] as const;

export type BoardFilter = (typeof boardFilters)[number]['key'] | 'all' | 'to-fix';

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
  | 'details_completed_at'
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
    complete: Boolean(session.details_completed_at),
    enrichment: session.enrichment_status,
    held: !session.has_rep_pitch && heldForReview(reviewBeforeLive, session),
    edited: session.has_rep_pitch,
    approved: session.pitch_approved_revision === session.details_revision,
  };
}

export function boardHref(eventId?: string, filter?: BoardFilter): string {
  const query = new URLSearchParams();
  query.set('event', eventId ?? 'all');
  if (filter && filter !== 'all') query.set('filter', filter);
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

export function boardMatches(filter: BoardFilter, lead: LeadState): boolean {
  switch (filter) {
    case 'follow-up':
      return lead.viewed && !lead.booked;
    case 'viewed':
      return lead.viewed;
    case 'booked':
      return lead.booked;
    case 'to-fix':
      return needsAttention(lead);
    case 'all':
      return true;
  }
}

export function leadStatus(lead: LeadState): string {
  if (!lead.complete) return 'Needs details';
  if (lead.booked) return 'Booked';
  if (lead.held && needsAttention(lead)) return 'Review note';
  if (!lead.edited && lead.enrichment === 'failed') return 'Safe note';
  if (lead.viewed) return 'Viewed';
  if (lead.edited || lead.enrichment === 'completed') return 'Page live';
  if (lead.enrichment === 'processing' || lead.enrichment === 'queued') return 'Writing note';
  return 'Met';
}

export function whatsappHref(phone: string | null | undefined): string | null {
  const tel = phoneHref(phone);
  return tel ? `https://wa.me/${tel.replace(/\D/g, '')}` : null;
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
