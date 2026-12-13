import { z } from 'zod';

/**
 * Step 4b: the plan the pitch is written from (pitch-v9). A short, structured read of the
 * conversation, made BEFORE the note. Blind test 2026-12-13: writing a plan first, then the
 * pitch from it, raised "would reply" from 2.0 to 3.3 on the same model.
 *
 * The rep's private note goes to the plan step ONLY. The plan sorts it: business detail the
 * prospect would expect us to know (usable_context, rephrased) from anything personal
 * (never_mention). The pitch sees the plan, never the raw note, and the gate refuses a pitch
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
  why_now: z
    .string()
    .max(300)
    .nullable()
    .describe('A deadline or trigger they mentioned, or null.'),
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
    .describe('Business details from the conversation safe to refer to, rephrased.'),
  never_mention: z
    .array(z.string().max(200))
    .max(10)
    .describe('Personal, sensitive or internal details that must not appear in the note.'),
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
