import 'server-only';
import { getBusinessProfile, getEvent, getProfile } from '@/lib/db/rep';
import type { Row } from '@/lib/db/types';
import { primaryProblem, publicEventName } from '@/lib/domain/pitch';
import { privateNoteFrom } from '@/lib/enrich/brief';
import { mentionsPrivateItem } from '@/lib/enrich/gate';
import { readPlan } from '@/lib/enrich/plan';
import { draftForChannel, type FollowupInput } from './draft';
import { EMAIL_SUBJECT_MAX, DEFAULT_SUBJECT, type ComposerChannel } from './composer';
import type { PrivateContext } from './refine';

export type DraftInput = Omit<FollowupInput, 'channel'>;

/** The inputs of the app's own draft. The private note is not one of them. */
export async function followupDraftInput(
  userId: string,
  session: Row<'sessions'>,
): Promise<DraftInput> {
  const [event, profile, business] = await Promise.all([
    getEvent(userId, session.event_id),
    getProfile(userId),
    getBusinessProfile(userId),
  ]);
  return {
    prospectName: session.prospect_name,
    repFullName: profile?.full_name?.trim() || 'the team',
    eventName: publicEventName(event?.name),
    problem: primaryProblem({
      problems: session.problems,
      customProblems: session.custom_problems,
    }),
    businessName: business?.company_name ?? null,
  };
}

/** The app's draft for one composer channel. */
export function aiDraft(
  channel: ComposerChannel,
  input: DraftInput,
): { body: string; subject: string | null } {
  const draft = draftForChannel(channel === 'sms' ? 'text' : channel, input);
  return {
    body: draft?.text ?? '',
    subject:
      channel === 'email' ? (draft?.subject ?? DEFAULT_SUBJECT).slice(0, EMAIL_SUBJECT_MAX) : null,
  };
}

/** Kept on the server, for the local checks only. */
export function privateContext(session: Row<'sessions'>): PrivateContext {
  return {
    privateNote: privateNoteFrom(session.memorable_info),
    neverMention: readPlan(session.research)?.never_mention ?? [],
  };
}

/**
 * The one point Mention may add: the first piece of the plan's usable (public, rephrased)
 * context that names no private item. Null when there is no plan or nothing qualifies, and then
 * the Mention button is not offered.
 */
export function approvedPoint(session: Row<'sessions'>): string | null {
  const plan = readPlan(session.research);
  if (!plan) return null;
  const point = plan.usable_context.find(
    (item) => item.trim() && !plan.never_mention.some((p) => mentionsPrivateItem(item, p)),
  );
  return point?.trim().replace(/[.!?]+$/, '') ?? null;
}
