/**
 * Small captions for the top of the page. PURE: nothing here invents data. A missing
 * or unreadable value gives null and the caller shows nothing.
 */

/** "2026-03-12" (an events.event_date) -> "12.03". Anything else -> null. */
export function formatEventDate(value: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value?.trim() ?? '');
  if (!m) return null;
  const month = Number(m[2]);
  const day = Number(m[3]);
  const date = new Date(Date.UTC(Number(m[1]), month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null; // e.g. 31 Feb
  return `${m[3]}.${m[2]}`;
}

/** An ISO instant -> "14:05" in the rep's time zone; UTC when the zone is missing or invalid. */
export function formatMetTime(
  iso: string | null | undefined,
  timeZone: string | null | undefined,
): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const format = (zone: string) =>
    new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: zone,
    }).format(date);
  try {
    return format(timeZone?.trim() || 'UTC');
  } catch {
    return format('UTC');
  }
}
