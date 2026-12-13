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
