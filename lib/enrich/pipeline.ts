import { generateText, Output, type LanguageModel } from 'ai';
import type { Json } from '@/lib/db/types';
import {
  PermanentJobError,
  RestartJobError,
  type JobContext,
  type JobHandler,
} from '@/lib/jobs/types';
import { composeBrief, type Brief } from './brief';
import {
  candidateDomains,
  companyKey,
  domainFromEmail,
  domainFromWebsite,
  pageNamesCompany,
} from './domain';
import { qualityGate, type GateFailure } from './gate';
import { htmlToText } from './html';
import { planSchema, sanitizePlan, type Plan } from './plan';
import {
  PITCH_PROMPT_VERSION,
  PITCH_PROMPT_VERSION_NO_PLAN,
  PLAN_PROMPT_VERSION,
  pitchPrompt,
  planPrompt,
  researchPrompt,
} from './prompts';
import {
  EMPTY_RESEARCH,
  researchOutputSchema,
  summaryEchoesInstructions,
  verifyEvidence,
  type PageText,
  type Research,
} from './research';
import { hasConversation } from '@/lib/domain/pitch';
import { snapshotSchema, type Snapshot } from './snapshot';

/**
 * The enrichment pipeline: the `enrich` job handler (spec §14).
 *
 *   snapshot   the inputs, read once and checkpointed
 *   1 resolve  company name -> domain                      cached by name, 30 days
 *   2 site     homepage + about page, via safeFetch         cached by domain, 7 days
 *   3 research structured, verified facts                   cached by domain + model, 7 days
 *   4 brief    pure
 *   4b plan    the conversation read into a plan; optional, never blocks
 *   5 pitch    the best model, under the concurrency limit  never cached
 *   6 gate     pure; one stricter retry of step 5, then the template
 *   7 commit   one transaction, refused if the rep edited mid-run
 *
 * Every effectful step goes through `step()`, so it checkpoints, a retry
 * resumes rather than restarts, and a step that will not fit in the remaining
 * time is never started (§13).
 *
 * All I/O is injected (EnrichDeps). Production wires Supabase, safeFetch, Redis
 * and the AI Gateway (deps.ts); the tests wire the in-process Postgres, a fake
 * web and the mock models — and run this exact code.
 */

export interface ResearchCache {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
}

export interface Semaphore {
  /** A release function, or null when every slot is taken. Never waits. */
  tryAcquire(): Promise<(() => Promise<void>) | null>;
}

export type ModelHandle = { id: string; model: LanguageModel };

export type CommitOutcome = 'committed' | 'replay' | 'stale' | 'inactive' | 'missing';
export type RejectOutcome = 'rejected' | 'stale' | 'inactive' | 'missing';

export type EnrichDeps = {
  loadSnapshot(sessionId: string): Promise<unknown | null>;
  commit(input: {
    sessionId: string;
    research: Research;
    pitch: string;
    model: string;
    /** PITCH_PROMPT_VERSION, recorded so ratings can be grouped by prompt. */
    prompt: string;
    revision: number;
  }): Promise<CommitOutcome>;
  reject(input: {
    sessionId: string;
    research: Research;
    reason: string;
    revision: number;
  }): Promise<RejectOutcome>;
  /** safeFetch in production. Throws when a guard refuses; `ok: false` for a 404. */
  fetchPage(url: string): Promise<{ ok: boolean; body: string; url: string }>;
  cache: ResearchCache;
  semaphore: Semaphore;
  researchModel: ModelHandle;
  pitchModel: ModelHandle;
  /** Reads the conversation into a plan before the pitch. Absent: no plan step, pitch-v8 as before. */
  planModel?: ModelHandle;
  /** LinkedIn profile facts for the lead (only the plan step reads them). Absent or failing: none. */
  personFacts?(sessionId: string): Promise<string[]>;
  personFactsTimeoutMs?: number;
  log(event: string, details: Record<string, unknown>): void;
  /** Injected so tests do not wait in real time. */
  sleep?(ms: number): Promise<void>;
};

const DAY = 24 * 60 * 60;

/**
 * Upper bounds, in milliseconds, used to decide whether a step may START. Each
 * model call is aborted a little before its step's bound, so a slow provider
 * fails the step cleanly (and retries from the checkpoint) rather than being
 * killed mid-step by the platform.
 */
export const STEP_MS = {
  snapshot: 5_000,
  resolve: 45_000,
  site: 30_000,
  research: 60_000,
  pitch: 60_000,
  plan: 35_000,
} as const;

const MODEL_TIMEOUT_MS = 50_000;
/** The plan is optional, so it gets less time than the pitch and never holds it up. */
const PLAN_TIMEOUT_MS = 25_000;

/** How long a model call waits for a free concurrency slot before deferring. */
const SEMAPHORE_PATIENCE_MS = 10_000;
/** How far into the future a deferred job is put back. */
const DEFER_SECONDS = 30;

type Resolved = { domain: string | null; source: Research['domainSource'] };
/** sections: the text per page (v0.4). A site read before v0.4 lacks it, so the keys moved on. */
type Site = { text: string; pages: string[]; sections?: PageText[] };
const SITE_KEY = (domain: string) => `site:v2:${domain}`;
const RESEARCH_KEY = (domain: string, model: string) => `research:v2:${domain}:${model}`;

// ------------------------------------------------------------- step 1

async function resolveDomain(snapshot: Snapshot, deps: EnrichDeps): Promise<Resolved> {
  // A site the rep typed or confirmed: a person checked it.
  const fromWebsite = domainFromWebsite(snapshot.session.prospect_website ?? null);
  if (fromWebsite) return { domain: fromWebsite, source: 'website' };

  // The prospect's own work address is the next strongest evidence.
  const fromEmail = domainFromEmail(snapshot.session.prospect_email);
  if (fromEmail) return { domain: fromEmail, source: 'email' };

  const company = snapshot.session.prospect_company;
  const key = companyKey(company);
  if (!key) return { domain: null, source: null };

  const cached = await deps.cache.get<{ domain: string | null }>(`resolve:${key}`);
  if (cached) return { domain: cached.domain, source: cached.domain ? 'guess' : null };

  // Guesses are checked in parallel but chosen in order, most likely first. A
  // guess counts only if that site's own homepage names the company.
  const candidates = candidateDomains(company);
  const verdicts = await Promise.all(
    candidates.map(async (domain) => {
      try {
        const page = await deps.fetchPage(`https://${domain}/`);
        if (!page.ok) return null;
        const { title, description, text } = htmlToText(page.body);
        return pageNamesCompany(company, [title, description, text].join(' ')) ? domain : null;
      } catch {
        return null; // unreachable, refused by safeFetch, or not a website at all
      }
    }),
  );

  const domain = verdicts.find((d): d is string => d !== null) ?? null;
  // A miss is cached briefly: a company's site may simply have been down.
  await deps.cache.set(`resolve:${key}`, { domain }, domain ? 30 * DAY : DAY);
  return { domain, source: domain ? 'guess' : null };
}

// ------------------------------------------------------------- step 2

async function fetchSite(domain: string | null, deps: EnrichDeps): Promise<Site> {
  if (!domain) return { text: '', pages: [] };

  const cached = await deps.cache.get<Site>(SITE_KEY(domain));
  if (cached) return cached;

  // §24.3: a site that is unreachable degrades SILENTLY. No page is not an
  // error; it only means the pitch is written from the remaining signals.
  const read = async (path: string) => {
    try {
      const page = await deps.fetchPage(`https://${domain}${path}`);
      return page.ok && page.body ? { url: page.url, page: htmlToText(page.body) } : null;
    } catch {
      return null;
    }
  };

  // The two pages are independent: read them together; /about-us only if /about is missing.
  const [home, aboutFirst] = await Promise.all([read('/'), read('/about')]);
  const about = aboutFirst ?? (await read('/about-us'));

  // Each page's text is kept apart as well, so every research claim can name the page its
  // quote is on. The model still reads them joined, exactly as before.
  const sections: PageText[] = [
    home && {
      url: home.url,
      text: [home.page.title, home.page.description, home.page.text.slice(0, 6_000)]
        .filter(Boolean)
        .join('\n\n'),
    },
    about && { url: about.url, text: about.page.text.slice(0, 4_000) },
  ].filter((p): p is PageText => Boolean(p && p.text));

  const site: Site = {
    text: sections
      .map((p) => p.text)
      .join('\n\n')
      .slice(0, 10_000),
    pages: [home?.url, about?.url].filter((u): u is string => Boolean(u)),
    sections,
  };

  // Only a successful read is cached; an outage is not remembered for a week.
  if (site.text) await deps.cache.set(SITE_KEY(domain), site, 7 * DAY);
  return site;
}

// ------------------------------------------------- the concurrency limit

async function withModelSlot<T>(
  deps: EnrichDeps,
  ctx: JobContext,
  fn: () => Promise<T>,
): Promise<T> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const deadline = Date.now() + SEMAPHORE_PATIENCE_MS;

  let release = await deps.semaphore.tryAcquire();
  while (!release && Date.now() < deadline) {
    await sleep(1_000);
    release = await deps.semaphore.tryAcquire();
  }

  if (!release) {
    // Busy, not broken: back in the queue for a moment, no attempt spent.
    deps.log('model_slot_busy', { jobId: ctx.job.id });
    ctx.defer(DEFER_SECONDS);
  }

  try {
    return await fn();
  } finally {
    await release();
  }
}

// ------------------------------------------------------------- step 3

async function research(
  snapshot: Snapshot,
  resolved: Resolved,
  site: Site,
  deps: EnrichDeps,
  ctx: JobContext,
): Promise<Research> {
  const base: Research = {
    ...EMPTY_RESEARCH,
    domain: resolved.domain,
    domainSource: resolved.source,
    pages: site.pages,
  };
  if (!site.text || !resolved.domain) {
    return { ...base, evidence: [], extraction: { status: 'no_site', proposed: 0, kept: 0 } };
  }

  // Keyed by model as well as domain: output from one model (or the mock) must
  // never be served as another's.
  const key = RESEARCH_KEY(resolved.domain, deps.researchModel.id);
  const cached = await deps.cache.get<Research>(key);
  if (cached) return { ...cached, domainSource: resolved.source };

  const { instructions, prompt } = researchPrompt(snapshot.session.prospect_company, site.text);

  const { output } = await withModelSlot(deps, ctx, () =>
    generateText({
      model: deps.researchModel.model,
      instructions,
      prompt,
      output: Output.object({ schema: researchOutputSchema }),
      abortSignal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
    }),
  );

  // Only claims whose quote is genuinely on a fetched page survive, each with that page and the
  // exact span (research.ts). A summary that echoes our own instructions is dropped.
  const evidence = verifyEvidence(output, site.sections ?? [{ url: '', text: site.text }]);
  const echoed = output.summary ? summaryEchoesInstructions(output.summary, instructions) : false;
  const result: Research = {
    ...base,
    summary: echoed ? null : output.summary,
    facts: evidence.map((e) => e.claim),
    evidence,
    extraction: {
      status: evidence.length ? 'found' : 'empty',
      proposed: output.facts.length,
      kept: evidence.length,
      ...(echoed ? { summaryDropped: true } : {}),
    },
    model: deps.researchModel.id,
  };

  await deps.cache.set(key, result, 7 * DAY);
  return result;
}

// ------------------------------------------------------------- step 5

/**
 * The plan (pitch-v9). Never blocks: any failure, timeout or busy model slot is null, and the
 * pitch is written exactly as before (pitch-v8). Checkpointed, so a retry does not re-plan.
 */
async function makePlan(brief: Brief, deps: EnrichDeps, ctx: JobContext): Promise<Plan | null> {
  const model = deps.planModel;
  if (!model) return null;
  const { instructions, prompt } = planPrompt(brief);
  let release: (() => Promise<void>) | null = null;
  try {
    // Never waits for a slot: a busy model means no plan, not a delayed pitch.
    release = await deps.semaphore.tryAcquire();
    if (!release) return null;
    const { output } = await generateText({
      model: model.model,
      instructions,
      prompt,
      output: Output.object({ schema: planSchema }),
      abortSignal: AbortSignal.timeout(PLAN_TIMEOUT_MS),
    });
    return sanitizePlan(output, brief.business.services);
  } catch (error) {
    // A fixed category only: the model's own message may quote untrusted input.
    const name = error instanceof Error ? error.name : '';
    const reason = /timeout|abort/i.test(name)
      ? 'timeout'
      : /json|parse|schema|validation|output/i.test(name)
        ? 'invalid_output'
        : 'provider_error';
    deps.log('plan_failed', { jobId: ctx.job.id, reason });
    return null;
  } finally {
    await release?.().catch(() => {});
  }
}

async function writePitch(
  brief: Brief,
  failures: GateFailure[],
  plan: Plan | null,
  deps: EnrichDeps,
  ctx: JobContext,
): Promise<string> {
  const { instructions, prompt } = pitchPrompt(brief, failures, plan);
  const { text } = await withModelSlot(deps, ctx, () =>
    generateText({
      model: deps.pitchModel.model,
      instructions,
      prompt,
      abortSignal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
    }),
  );
  return text.trim();
}

// ------------------------------------------------------------ the handler

export function createEnrichHandler(deps: EnrichDeps): JobHandler {
  return async (ctx) => {
    const { job, step } = ctx;
    const sessionId = job.session_id;
    if (!sessionId) throw new PermanentJobError('enrich job has no session');

    // The inputs, once. Every later step and every retry reads this checkpoint.
    const raw = await step('snapshot', STEP_MS.snapshot, async () => {
      const value = await deps.loadSnapshot(sessionId);
      if (value === null) throw new PermanentJobError('session no longer exists');
      return value as Json;
    });

    const parsed = snapshotSchema.safeParse(raw);
    if (!parsed.success)
      throw new PermanentJobError(`unreadable snapshot: ${parsed.error.message}`);
    const snapshot = parsed.data;
    if (snapshot.session.status !== 'active') throw new PermanentJobError('session was voided');

    // A save can land between the claim and the first snapshot. Release the
    // old claim before starting paid work with inputs from a different revision.
    const payload = job.payload;
    if (
      payload &&
      typeof payload === 'object' &&
      !Array.isArray(payload) &&
      typeof payload.details_revision === 'number' &&
      payload.details_revision !== snapshot.session.details_revision
    ) {
      throw new RestartJobError('the session was edited before its snapshot was read');
    }

    if (!hasConversation(snapshot.session)) {
      throw new PermanentJobError('session has no conversation');
    }

    const resolved = await step('resolve', STEP_MS.resolve, () => resolveDomain(snapshot, deps));
    const site = await step('site', STEP_MS.site, () => fetchSite(resolved.domain, deps));
    const found = (await step(
      'research',
      STEP_MS.research,
      async () => (await research(snapshot, resolved, site, deps, ctx)) as unknown as Json,
    )) as unknown as Research;

    const brief = composeBrief(snapshot, found);
    if (deps.planModel && deps.personFacts) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      brief.personFacts = await Promise.race([
        deps.personFacts(sessionId).catch(() => []),
        new Promise<string[]>((resolve) => {
          timer = setTimeout(() => resolve([]), deps.personFactsTimeoutMs ?? 3_000);
        }),
      ]).finally(() => clearTimeout(timer));
    }

    // Checkpoint keys carry the prompt version: a draft saved under an older prompt is
    // never reused (and so never committed) as this version's output.
    // No plan model wired: no plan step at all (no 35 s budget, no checkpoint).
    const plan = deps.planModel
      ? ((await step(
          `plan@${PLAN_PROMPT_VERSION}`,
          STEP_MS.plan,
          async () => (await makePlan(brief, deps, ctx)) as unknown as Json,
        )) as unknown as Plan | null)
      : null;
    const promptVersion = plan ? PITCH_PROMPT_VERSION : PITCH_PROMPT_VERSION_NO_PLAN;
    // Stored with the research so the rep can read it; the prospect's page never does.
    const stored: Research & { plan?: Plan } = plan ? { ...found, plan } : found;

    const pitchKey = `pitch@${promptVersion}`;
    let pitch = await step(pitchKey, STEP_MS.pitch, () => writePitch(brief, [], plan, deps, ctx));
    let verdict = qualityGate(pitch, brief, plan);
    const firstFailures = verdict.failures;

    if (!verdict.pass) {
      // §14.2: re-run step 5 only, once, with a stricter prompt naming the faults.
      deps.log('quality_gate_retry', {
        sessionId,
        failures: verdict.failures.map((f) => f.check),
      });
      pitch = await step(`pitch_strict@${promptVersion}`, STEP_MS.pitch, () =>
        writePitch(brief, verdict.failures, plan, deps, ctx),
      );
      verdict = qualityGate(pitch, brief, plan);
    }

    const outcome = verdict.pass
      ? await deps.commit({
          sessionId,
          research: stored,
          pitch,
          model: deps.pitchModel.id,
          prompt: promptVersion,
          revision: brief.revision,
        })
      : await deps.reject({
          sessionId,
          research: stored,
          reason: verdict.failures.map((f) => f.detail).join('; '),
          revision: brief.revision,
        });

    if (outcome === 'stale') {
      // The rep edited the session while this ran. Start again from the new
      // details — the newest details always win (§10.2).
      throw new RestartJobError('the session was edited while this ran');
    }

    deps.log('enrichment_finished', {
      sessionId,
      outcome,
      gate: verdict.pass ? (firstFailures.length ? 'passed_on_retry' : 'passed') : 'rejected',
      rejectedFor: verdict.pass ? undefined : verdict.failures.map((f) => f.check),
      facts: found.facts.length,
      domainSource: found.domainSource,
    });
  };
}
