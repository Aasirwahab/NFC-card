import { profileUrl } from '@/lib/lookup/linkedin';
import type { SearchFn, SearchResult } from '@/lib/search/types';

/**
 * "Who is this LinkedIn link?" One web search for the profile's own address; the title of
 * the result that IS that profile ("Ali Hassan - Chief Financial Officer at Inntelo AI -
 * LinkedIn") gives name, job title and company. Search-result text only: LinkedIn is never
 * loaded. Anything not clearly readable is null: a company is never guessed. PURE apart
 * from the injected search.
 */

export type LinkedInProfile = {
  name: string;
  /** Everything after the name, as written (for the rep to read); null when there is none. */
  headline: string | null;
  title: string | null;
  company: string | null;
};

/** The slug of a LinkedIn /in/ profile link (lower case, decoded); null for anything else. */
export function profileSlug(raw: string): string | null {
  const canonical = profileUrl(raw);
  if (!canonical) return null;
  const slug = canonical.slice('https://www.linkedin.com/in/'.length);
  try {
    return decodeURIComponent(slug).toLowerCase();
  } catch {
    return slug.toLowerCase();
  }
}

/** Words that make a phrase a job title rather than a company. */
const TITLE_WORDS =
  /\b(ceo|cfo|coo|cto|cmo|cio|ciso|cpo|chro|chief|founder|co-?founder|owner|president|vice president|vp|svp|evp|director|head|manager|lead|principal|partner|associate|analyst|consultant|advisor|adviser|engineer|developer|architect|designer|officer|executive|specialist|coordinator|administrator|assistant|supervisor|recruiter|accountant|attorney|lawyer|solicitor|professor|lecturer|researcher|scientist|student|intern|trainee|freelance|freelancer|self-employed|retired|entrepreneur|investor|chairman|chair|controller|strategist|representative|rep|agent|broker|surveyor|technician|operator|buyer|planner|producer|editor|writer|journalist|teacher|nurse|doctor|physician|dentist)\b/i;

/** "Title at Company" in a few languages; the first one found splits it. */
const AT = /\s(?:at|@|bei|chez)\s/i;

/** Not an employer: nobody works for "Self-employed". */
const NOT_A_COMPANY =
  /^(self[- ]?employed|freelance|freelancer|independent|retired|unemployed|linkedin|student|n\/a|none)$/i;

function clean(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:.\-–—|·]+|[\s,;:\-–—|·]+$/g, '')
    .trim();
}

function company(text: string): string | null {
  const c = clean(text.replace(/[.…]+$/, ''));
  if (c.length < 2 || c.length > 160 || NOT_A_COMPANY.test(c)) return null;
  return c;
}

function title(text: string): string | null {
  const t = clean(text.replace(/[.…]+$/, ''));
  return t.length >= 2 && t.length <= 120 ? t : null;
}

/** The name part: credentials after a comma go, Korean "님" goes; null when it is not a plausible name. */
function personName(text: string): string | null {
  const n = clean(text.split(',')[0]!)
    .replace(/(?<=\p{Script=Hangul})\s*님$/u, '')
    .trim();
  if (n.length < 2 || n.length > 80) return null;
  if (!/\p{L}/u.test(n) || /[|@/\\\d]/.test(n)) return null;
  if (/^linkedin$/i.test(n)) return null;
  return n;
}

/**
 * Reads one result title. Handles "Name - Title at Company - LinkedIn", "Name - Company |
 * LinkedIn", "Name - Title - Company | LinkedIn", a cut-off "...", and Korean "님".
 */
export function parseProfileTitle(rawTitle: string): LinkedInProfile | null {
  const truncated = /(\.{3}|…)\s*$/.test(rawTitle.trim());
  const text = rawTitle
    .replace(/(\.{3}|…)\s*$/, '')
    .replace(/\s*(?:[|·]|[-–—])\s*LinkedIn\s*$/i, '')
    .trim();
  const [first, ...rest] = text.split(/\s+(?:[-–—]|\|)\s+/).map((p) => p.trim());
  // A name cut off by the search engine is not a name.
  if (truncated && rest.length === 0) return null;
  const name = personName(first ?? '');
  if (!name) return null;
  const parts = rest.filter(Boolean);
  const headline = parts.length > 0 ? clean(parts.join(' - ')) : null;
  const result: LinkedInProfile = { name, headline: headline || null, title: null, company: null };
  if (parts.length === 0) return result;

  // The last piece of a cut-off title may be half a word: it is never used.
  const usable = truncated ? parts.slice(0, -1) : parts;
  const head = parts[0]!;
  const split = head.split(AT);

  if (split.length >= 2) {
    const [t, ...c] = split;
    result.title = title(t!);
    // "Title at Company" cut off inside the company: the company is half-written, so none.
    result.company = truncated && parts.length === 1 ? null : company(c.join(' at '));
    return result;
  }

  if (usable.length === 0) return result; // only a cut-off piece
  if (parts.length === 1) {
    // "Name - X": a job title, or a company; the title words decide.
    if (TITLE_WORDS.test(head)) result.title = title(head);
    else result.company = company(head);
    return result;
  }
  if (parts.length === 2 && TITLE_WORDS.test(head) && !TITLE_WORDS.test(parts[1]!)) {
    // "Name - Title - Company".
    result.title = title(head);
    result.company = usable.length === 2 ? company(parts[1]!) : null;
    return result;
  }
  // Anything longer or odder: the title if it reads as one, never a guessed company.
  if (TITLE_WORDS.test(head)) result.title = title(head);
  return result;
}

/** The profile a search found for this slug: only a result at exactly that /in/ address counts. */
export function profileFromResult(slug: string, results: SearchResult[]): LinkedInProfile | null {
  const want = slug.trim().toLowerCase();
  if (!want) return null;
  for (const r of results) {
    if (profileSlug(r.url) !== want) continue;
    const profile = parseProfileTitle(r.title);
    if (profile) return profile;
  }
  return null;
}

/** One search for the link's own address; null when the link is not a profile or nothing matches. */
export async function lookupLinkedInProfile(input: {
  search: SearchFn;
  url: string;
}): Promise<LinkedInProfile | null> {
  const slug = profileSlug(input.url);
  if (!slug) return null;
  // The slug came from a URL path: no quotes or line breaks can ride into the query.
  const safe = slug.replace(/["\s]/g, '');
  const results = await input.search(`"linkedin.com/in/${safe}"`, { count: 10 });
  return profileFromResult(slug, results);
}
