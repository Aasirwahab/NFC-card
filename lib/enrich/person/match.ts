import { nameRelation } from '@/lib/lookup/linkedin';

/**
 * Is the profile's name the lead's name? Roughly: accents, case, nicknames (Rob / Robert)
 * and a one-letter typo in the first name pass. Fails closed: a wrong person's job on a
 * rep's lead is worse than none, so a lead with no full name never gets facts attached.
 */
export function profileNameMatches(leadName: string | null, profileName: string | null): boolean {
  const lead = (leadName ?? '').trim();
  const found = (profileName ?? '').trim();
  if (lead.split(/\s+/).length < 2 || !found) return false;
  return nameRelation(lead, found) !== 'different';
}

/**
 * A canonical profile link safe to hand to the provider: https://www.linkedin.com/in/<slug>
 * with a slug of only letters, digits, "-", "_" and well-formed "%XX" escapes. The decoded
 * slug may hold no slash, backslash, dot, NUL or other control character (no path tricks
 * through the provider's URL handling), and a "%" not followed by two hex digits is refused.
 */
export function isSafeProfileUrl(url: string): boolean {
  const m = /^https:\/\/www\.linkedin\.com\/in\/([A-Za-z0-9\-_%]+)$/.exec(url);
  if (!m) return false;
  const slug = m[1]!;
  if (/%(?![0-9A-Fa-f]{2})/.test(slug)) return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(slug);
  } catch {
    return false;
  }
  return !/[/\\.\u0000-\u001f\u007f-\u009f]/.test(decoded);
}
