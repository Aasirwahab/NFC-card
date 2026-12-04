export type CaptureDraft = {
  name: string;
  company: string;
  website: string;
  email: string;
  phone: string;
  linkedin: string;
  niche: string;
  problems: string[];
  customProblems: string;
};

/** Only these fields may be kept on the phone; never the private note. */
export function serializeCaptureDraft(draft: CaptureDraft): string {
  return JSON.stringify({
    savedAt: Date.now(),
    name: draft.name,
    company: draft.company,
    website: draft.website,
    email: draft.email,
    phone: draft.phone,
    linkedin: draft.linkedin,
    niche: draft.niche,
    problems: draft.problems,
    customProblems: draft.customProblems,
  });
}

/** A draft is dropped after this long: it holds a prospect's details. */
export const DRAFT_MAX_AGE_MS = 12 * 60 * 60 * 1000;

const KEYS = [
  'name',
  'company',
  'website',
  'email',
  'phone',
  'linkedin',
  'niche',
  'customProblems',
] as const;

/** Do two drafts hold the same form values? PURE. */
export function sameDraft(a: CaptureDraft, b: CaptureDraft): boolean {
  return (
    KEYS.every((k) => a[k] === b[k]) &&
    a.problems.length === b.problems.length &&
    a.problems.every((p, i) => p === b.problems[i])
  );
}

/**
 * The values a stored draft holds, with anything missing or odd taken from `base` (what the form
 * showed before). An older draft kept the quick note apart as `line`: it is folded into the note. PURE.
 */
export function draftValues(d: Record<string, unknown>, base: CaptureDraft): CaptureDraft {
  const text = (k: 'name' | 'company' | 'website' | 'email' | 'phone' | 'linkedin') =>
    typeof d[k] === 'string' ? (d[k] as string) : base[k];
  const kept = [d.customProblems, d.line].filter(
    (x): x is string => typeof x === 'string' && x.trim() !== '',
  );
  return {
    name: text('name'),
    company: text('company'),
    website: text('website'),
    email: text('email'),
    phone: text('phone'),
    linkedin: text('linkedin'),
    niche: typeof d.niche === 'string' && d.niche ? d.niche : base.niche,
    problems: Array.isArray(d.problems)
      ? d.problems.filter((p): p is string => typeof p === 'string')
      : base.problems,
    customProblems: kept.length > 0 ? kept.join('\n') : base.customProblems,
  };
}

/**
 * Bring a stored draft back only when it is recent, holds something the form does not already
 * show, and is newer than the last save of the lead on the server (so an old draft never
 * overwrites a later save). Works for a saved lead too. PURE.
 */
export function shouldRestoreDraft(
  stored: Record<string, unknown>,
  base: CaptureDraft,
  serverUpdatedAt: string | null,
  now: number,
): boolean {
  const at = stored.savedAt;
  if (typeof at !== 'number' || now - at > DRAFT_MAX_AGE_MS) return false;
  const saved = serverUpdatedAt ? Date.parse(serverUpdatedAt) : NaN;
  if (Number.isFinite(saved) && at <= saved) return false;
  return !sameDraft(draftValues(stored, base), base);
}

/** True when a stored draft is too old to keep. */
export function draftExpired(stored: Record<string, unknown>, now: number): boolean {
  return typeof stored.savedAt !== 'number' || now - stored.savedAt > DRAFT_MAX_AGE_MS;
}

/**
 * What the autosave does on a pause: nothing right after a save, forget the draft when the form
 * is back to what was saved, otherwise keep it. The same for a new lead and a saved one. PURE.
 */
export function draftAction(input: { saved: boolean; dirty: boolean }): 'skip' | 'clear' | 'write' {
  if (input.saved) return 'skip';
  return input.dirty ? 'write' : 'clear';
}
