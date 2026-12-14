import { z } from 'zod';
import { mentionsPrivateItem } from './gate';

/**
 * Step 4b: the plan the pitch is written from (pitch-v9). A short, structured read of the
 * conversation, made BEFORE the note. Blind test 2026-12-13: writing a plan first, then the
 * pitch from it, raised "would reply" from 2.0 to 3.3 on the same model.
 *
 * The rep's private note is never sent to the planner or any other model (T-101). The plan
 * sorts the public context: business detail the prospect would expect us to know
 * (usable_context, rephrased) from anything personal (never_mention). The gate refuses a pitch
 * that names a never_mention detail.
 *
 * The plan is stored in sessions.research.plan for the rep to read. The prospect's page
 * never reads it.
 */
export const planSchema = z.object({
  their_real_problem: z
    .string()
    .max(400)
    .describe('The business problem behind what they said, in one sentence.'),
  why_now: z.string().max(300).nullable().describe('A public deadline or trigger, or null.'),
  constraints: z
    .array(z.string().max(200))
    .max(6)
    .describe('Things the solution must respect, e.g. systems they will not replace.'),
  best_service: z
    .string()
    .max(200)
    .describe('Exactly one service from the business list that fits best.'),
  angle: z.string().max(400).describe('How to frame it for this person, given their role.'),
  usable_context: z
    .array(z.string().max(200))
    .max(6)
    .describe('Public business details safe to refer to, rephrased.'),
  never_mention: z
    .array(z.string().max(200))
    .max(10)
    .describe('Anything personal or sensitive about the person.'),
  intent: z.enum(['high', 'medium', 'low', 'unknown']),
  next_step: z.string().max(300).describe('The single most sensible next step.'),
});

export type Plan = z.infer<typeof planSchema>;

/**
 * Reads a stored plan back out of sessions.research (untrusted JSON: it was written by this
 * code, but the column is free-form). Null when absent or malformed.
 */
export function readPlan(research: unknown): Plan | null {
  if (!research || typeof research !== 'object') return null;
  const parsed = planSchema.safeParse((research as { plan?: unknown }).plan);
  return parsed.success ? parsed.data : null;
}

/** Cleans text and, when over `max`, ends it on a whole word with an ellipsis (never mid-word). */
export const clip = (text: string, max: number) => {
  const t = text
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max - 1);
  const space = head.lastIndexOf(' ');
  // shortcut: a single word longer than max is cut hard; plan text is prose, so upgrade if that shows up.
  const whole = space > 0 && t[max - 1] !== ' ' ? head.slice(0, space) : head;
  return `${whole.replace(/[\s,;:.\-—]+$/, '')}…`;
};

const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);

/**
 * The writer is told to recommend best_service, so it must be one of the business's own
 * services and not a private detail. Otherwise: the service sharing most words with the
 * problem, or '' (the writer then describes what the business does in one thing).
 */
function pickService(chosen: string, problem: string, services: string[], never: string[]): string {
  const safe = services.filter((s) => !never.some((n) => mentionsPrivateItem(s, n)));
  const want = clip(chosen, 200).toLowerCase();
  const exact = safe.find((s) => clip(s, 200).toLowerCase() === want);
  if (exact) return clip(exact, 200);
  const theirs = words(problem);
  let best = '';
  let top = 0;
  for (const s of safe) {
    let n = 0;
    for (const w of words(s)) if (theirs.has(w)) n++;
    if (n > top) {
      top = n;
      best = s;
    }
  }
  return clip(best, 200);
}

/**
 * Run before the writer sees the plan. The planner reads untrusted LinkedIn and website text,
 * so it could copy a sensitive detail into a field the writer is allowed to use. Any such
 * string (it names a never_mention item: the phrase, or two or more of its distinctive words)
 * is dropped, and every field is capped. Pure and deterministic.
 */
export function sanitizePlan(plan: Plan, services: string[]): Plan {
  const never = plan.never_mention.map((n) => clip(n, 200)).filter(Boolean);
  const keep = (text: string, max: number) => {
    const t = clip(text, max);
    return never.some((item) => mentionsPrivateItem(t, item)) ? '' : t;
  };
  const bestService = pickService(plan.best_service, plan.their_real_problem, services, never);
  const keepAll = (items: string[], max: number) => items.map((i) => keep(i, max)).filter(Boolean);
  return {
    ...plan,
    their_real_problem: keep(plan.their_real_problem, 400),
    best_service: bestService,
    why_now: plan.why_now === null ? null : keep(plan.why_now, 300) || null,
    constraints: keepAll(plan.constraints, 160),
    angle: keep(plan.angle, 400),
    usable_context: keepAll(plan.usable_context, 160),
    never_mention: never,
    next_step: keep(plan.next_step, 300),
  };
}
