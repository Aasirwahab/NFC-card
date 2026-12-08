import { publicWebsiteHref } from '@/lib/domain/public-profile';

/**
 * What the prospect page leads with. PURE and dependency-light: the prospect page's
 * browser bundle imports it, and the page has a two-second budget.
 *
 * One dominant action. A calendar, when the rep has one, beats everything; with none,
 * saving the rep's contact is the action. LinkedIn, sharing details and email are
 * secondary and never compete with it.
 */
export type PrimaryCta = 'book' | 'reply' | 'save';

/**
 * With no calendar, the rep replying personally is the action, when the follow-up
 * request is available (never in the rep's own preview). Saving the contact is then quiet.
 */
export function choosePrimaryCta({
  hasBooking,
  canReply = false,
}: {
  hasBooking: boolean;
  canReply?: boolean;
}): PrimaryCta {
  return hasBooking ? 'book' : canReply ? 'reply' : 'save';
}

/** The one follow-up action: opens the request sheet, where the prospect picks how. */
export function replyLabel(first: string): string {
  return `Ask ${first} to get in touch`;
}

/** The same action as a quiet second choice under Book. */
export function replyInsteadLabel(first: string): string {
  return replyLabel(first);
}

/**
 * "Book a 15-min call" only when the rep's own link says so. Cal.com event paths
 * usually carry the length ("sam/15min", "sam/30-min-intro"); where they do not, the
 * label makes no claim about how long the call is.
 */
export function bookLabel(calLink: string, first: string): string {
  const slug = calLink.split('/').pop() ?? '';
  const minutes = /(?:^|[^0-9])(\d{1,3})[-_ ]?min/i.exec(slug)?.[1];
  return minutes ? `Book a ${Number(minutes)}-min call` : `Book a call with ${first}`;
}

export function saveLabel(first: string): string {
  return `Save ${first}’s contact`;
}

/** Offer the calendar right after a contact is saved, when the rep has one. */
export function offerBookAfterSave({ hasBooking }: { hasBooking: boolean }): boolean {
  return hasBooking;
}

export type TrustItem =
  | { kind: 'private'; text: string }
  | { kind: 'privacy'; text: string; href: string }
  | { kind: 'website'; text: string; href: string };

/**
 * The trust strip: only things that are true of every page and the rep's own data.
 * No ratings, logos, counts or certifications are ever produced here.
 */
export function trustItems({
  first,
  website,
}: {
  first: string;
  website: string | null | undefined;
}): TrustItem[] {
  const items: TrustItem[] = [
    { kind: 'private', text: `Shared with ${first} only. Stored securely.` },
    { kind: 'privacy', text: 'See Privacy', href: '/privacy' },
  ];
  const href = publicWebsiteHref(website);
  if (href) {
    items.push({ kind: 'website', text: new URL(href).host.replace(/^www\./, ''), href });
  }
  return items;
}
