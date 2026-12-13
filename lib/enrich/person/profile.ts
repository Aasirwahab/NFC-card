import { FixedApiError } from '@/lib/http/fixed-api';
import type { JobHandler } from '@/lib/jobs/types';
import { profileNameMatches } from './match';
import type { FetchedProfile, PersonFacts, PersonProvider } from './types';

/** The cached outcome of an earlier lookup of the same link, newer than CACHE_DAYS. */
export const CACHE_DAYS = 30;

export type LoadedLead = {
  status: string;
  url: string;
  userId: string;
  leadName: string | null;
  /** The session's link as it is now, canonical. */
  currentUrl: string | null;
  sessionActive: boolean;
};

export type FinishResult = {
  status: 'done' | 'not_matched' | 'error' | 'skipped';
  evidence: string;
  profileName?: string | null;
  facts?: PersonFacts;
  costUsd?: number;
  /** Kept from the cached lookup, so a copy never extends the 30 days. */
  fetchedAt?: string;
};

export type ProfileFetchDeps = {
  /** Null when the feature is off (no token): jobs then finish quietly as skipped. */
  provider: PersonProvider | null;
  load(sessionId: string): Promise<LoadedLead | null>;
  /** A finished lookup of this link by anyone, under CACHE_DAYS old. */
  cached(url: string): Promise<{ profile: FetchedProfile; fetchedAt: string } | null>;
  /** Spends one of the rep's daily lookups. False when the cap is used up. */
  spendBudget(userId: string): Promise<boolean>;
  /** Only ever changes a row that is still queued and still holds this link. */
  finish(sessionId: string, url: string, result: FinishResult): Promise<void>;
  log(event: string, details: Record<string, unknown>): void;
};

/** One try, then one more, for failures that may pass (a timeout, a network blip, 429, 5xx). */
async function fetchWithRetry(provider: PersonProvider, url: string) {
  try {
    return await provider.fetchProfile(url);
  } catch (error) {
    const retryable =
      error instanceof FixedApiError &&
      (error.reason === 'timeout' ||
        error.reason === 'network' ||
        (error.reason === 'status' && (error.status === 429 || (error.status ?? 0) >= 500)));
    if (!retryable) throw error;
    return provider.fetchProfile(url);
  }
}

const facts = (p: FetchedProfile): PersonFacts => ({
  title: p.title,
  company: p.company,
  headline: p.headline,
  roles: p.roles,
  country: p.country,
});

export function createProfileFetchHandler(deps: ProfileFetchDeps): JobHandler {
  return async (context) => {
    const sessionId = context.job.session_id;
    if (!sessionId) return;
    const loaded = await deps.load(sessionId);
    if (!loaded || loaded.status !== 'queued') return;
    const { url } = loaded;
    const end = (result: FinishResult) => deps.finish(sessionId, url, result);

    try {
      if (!loaded.sessionActive)
        return await end({ status: 'skipped', evidence: 'session voided' });
      // The link was edited since this job was queued; the newer job handles it.
      if (loaded.currentUrl !== url) return;
      if (!deps.provider) return await end({ status: 'skipped', evidence: 'feature off' });

      const hit = await deps.cached(url);
      let profile: FetchedProfile | null = hit?.profile ?? null;
      let costUsd = 0;
      if (!hit) {
        // The rep may have pressed "Not them? Remove" (or changed the link) while this job
        // waited: look again right before the paid call.
        const again = await deps.load(sessionId);
        if (!again || again.status !== 'queued' || again.url !== url) return;
        if (!(await deps.spendBudget(loaded.userId))) {
          return await end({ status: 'skipped', evidence: 'daily cap reached' });
        }
        let result;
        try {
          result = await fetchWithRetry(deps.provider, url);
        } catch (error) {
          // Quiet: no throw, so no job retry (a timeout may still have been charged).
          const reason = error instanceof FixedApiError ? error.reason : 'unknown';
          deps.log('profile_fetch_failed', { sessionId, reason });
          return await end({ status: 'error', evidence: `lookup failed (${reason})` });
        }
        profile = result.profile;
        costUsd = result.costUsd;
        deps.log('profile_fetch_done', {
          sessionId,
          found: Boolean(profile),
          latencyMs: result.latencyMs,
          costUsd,
        });
        if (!profile)
          return await end({ status: 'not_matched', evidence: 'no profile found', costUsd });
      }

      if (!profile || !profileNameMatches(loaded.leadName, profile.name)) {
        return await end({ status: 'not_matched', evidence: 'name mismatch', costUsd });
      }
      return await end({
        status: 'done',
        evidence: 'name matches',
        profileName: profile.name,
        facts: facts(profile),
        costUsd,
        fetchedAt: hit?.fetchedAt,
      });
    } catch (error) {
      // A database failure: let the runner retry; on its last attempt close the row.
      if (context.job.attempts >= context.job.max_attempts) {
        await end({ status: 'error', evidence: 'job failed; attempts exhausted' }).catch(() => {});
      }
      throw error;
    }
  };
}
