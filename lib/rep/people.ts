import type { LeadGroup } from '@/lib/rep/board';

/** One person on the People tab: plain data, so it can cross to the client list. */
export type PeopleLead = {
  id: string;
  eventId: string;
  group: LeadGroup | null;
  /** Captured without a card. */
  cardFree: boolean;
  name: string;
  company: string | null;
  initials: string;
  /** Status word for the row: Reply now, Needs you, Waiting, Hot, Card-free, or the page state. */
  status: string;
  /** Short age for search results: "6d", "3h", "just now". */
  age: string;
  /** Everything the search looks in, one string. */
  searchText: string;
  /** The rep's private note: never leaves this screen. */
  note: string | null;
  problems: string[];
  customProblems: string | null;
  registeredAt: number;
};

export type PeopleEvent = { id: string; name: string; eventDate: string | null };

/** all, a lead group (hot, waiting) or card-free, or `event:<id>`. */
export type PeopleChip = 'all' | 'hot' | 'waiting' | 'card-free' | `event:${string}`;

export const groupChips = [
  { key: 'all', label: 'All' },
  { key: 'hot', label: 'Hot' },
  { key: 'waiting', label: 'Waiting' },
  { key: 'card-free', label: 'Card-free' },
] as const satisfies readonly { key: PeopleChip; label: string }[];

export const NO_EVENT = 'none';
export const PREVIEW_ROWS = 2;

export function filterLeads<T extends { searchText: string }>(leads: T[], search: string): T[] {
  const query = search.trim().toLowerCase();
  return query ? leads.filter(({ searchText }) => searchText.toLowerCase().includes(query)) : leads;
}

export function chipMatches(
  lead: Pick<PeopleLead, 'group' | 'eventId' | 'cardFree'>,
  chip: PeopleChip,
) {
  if (chip === 'all') return true;
  if (chip === 'card-free') return lead.cardFree;
  if (chip.startsWith('event:')) return lead.eventId === chip.slice('event:'.length);
  return lead.group === chip;
}

/**
 * Events by the most recent person met there, then by event date, then as they arrived.
 * "Unsorted" goes last.
 */
export function newestEventsFirst<T extends { id: string; name: string; eventDate: string | null }>(
  events: T[],
  leads: Pick<PeopleLead, 'eventId' | 'registeredAt'>[],
): T[] {
  const latest = new Map<string, number>();
  for (const { eventId, registeredAt } of leads)
    if (registeredAt > (latest.get(eventId) ?? -Infinity)) latest.set(eventId, registeredAt);
  const key = ({ id, eventDate }: T) => {
    const dated = Date.parse(eventDate ?? '');
    return latest.get(id) ?? (Number.isFinite(dated) ? dated : -Infinity);
  };
  return events
    .map((event, index) => ({ event, index }))
    .sort(
      (a, b) =>
        Number(a.event.name === 'Unsorted') - Number(b.event.name === 'Unsorted') ||
        key(b.event) - key(a.event) ||
        a.index - b.index,
    )
    .map(({ event }) => event);
}

/** "2026-12-08" as "08.12". */
export function eventShortDate(eventDate: string | null): string | null {
  const match = /^\d{4}-(\d{2})-(\d{2})/.exec(eventDate ?? '');
  return match ? `${match[2]}.${match[1]}` : null;
}

export type EventSection = {
  id: string;
  name: string;
  date: string | null;
  leads: PeopleLead[];
};

/** One section per event with people in it (newest event first), then "No event". */
export function eventSections(leads: PeopleLead[], events: PeopleEvent[]): EventSection[] {
  const known = new Set(events.map(({ id }) => id));
  const byRecent = [...leads].sort((a, b) => b.registeredAt - a.registeredAt);
  const sections = newestEventsFirst(events, leads).map(({ id, name, eventDate }) => ({
    id,
    name,
    date: eventShortDate(eventDate),
    leads: byRecent.filter((lead) => lead.eventId === id),
  }));
  const orphans = byRecent.filter((lead) => !known.has(lead.eventId));
  if (orphans.length) sections.push({ id: NO_EVENT, name: 'No event', date: null, leads: orphans });
  return sections.filter(({ leads: rows }) => rows.length > 0);
}

/** The status word People shows: the follow-up state first, else the page state. */
export function peopleStatus(group: LeadGroup | null, pageStatus: string, cardFree: boolean) {
  switch (group) {
    case 'reply-now':
      return 'Reply now';
    case 'needs-you':
      return 'Needs you';
    case 'waiting':
      return 'Waiting';
    case 'hot':
      return 'Hot';
    case 'saved':
      return cardFree ? 'Card-free' : pageStatus;
    default:
      return pageStatus;
  }
}

/** "6d ago" as "6d". */
export function shortAge(relative: string): string {
  return relative.replace(/ ago$/, '');
}

export type TextPart = { text: string; match: boolean };

/** Splits text around every case-insensitive occurrence of the query, for <mark>. */
export function highlightParts(text: string, search: string): TextPart[] {
  const query = search.trim();
  if (!query) return [{ text, match: false }];
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  const parts: TextPart[] = [];
  let last = 0;
  for (const found of text.matchAll(pattern)) {
    if (!found[0]) continue;
    if (found.index > last) parts.push({ text: text.slice(last, found.index), match: false });
    parts.push({ text: found[0], match: true });
    last = found.index + found[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), match: false });
  return parts.length ? parts : [{ text, match: false }];
}
