import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ProspectView } from '@/app/c/[code]/prospect-view';
import { previewForRep, shownPitch } from '@/lib/db/landing';
import { requireRep } from '@/lib/db/server';
import { serviceClient } from '@/lib/db/service';
import type { Research } from '@/lib/enrich/research';
import { CONVERSATION_REQUIRED, hasConversation } from '@/lib/domain/pitch';
import { heldForReview } from '@/lib/domain/render-state';
import { ApprovePitch } from './approve-pitch';
import { PitchTools } from './pitch-tools';
import { WebsiteCheck } from './website-check';
import { prospectFonts } from '@/app/c/[code]/fonts';
import { isUuid } from '@/lib/domain/ids';
import signal from '../../../signal.module.css';

export const metadata = { title: 'Preview', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * "Preview as the prospect" (spec §14.5).
 *
 * The rep's own tap shows the rep view (§8), so without this a rep never sees
 * what their prospect will see. The page below the tools is the REAL prospect
 * component, fed by the same loader as a real tap — the preview cannot drift
 * from the page.
 *
 * Nothing here records a view. A preview is not a tap (§10.4).
 */
export default async function PreviewPage({ params }: PageProps<'/sessions/[id]/preview'>) {
  const rep = await requireRep();
  const { id } = await params;
  if (!isUuid(id)) notFound();

  // Read separately from the prospect loader: research never goes near the
  // prospect's page, only the rep's question about a guessed site does. Scoped by
  // user_id, so it can start alongside the ownership-checked load.
  const [resolved, { data: stored }] = await Promise.all([
    previewForRep(rep.userId, id),
    serviceClient()
      .from('sessions')
      .select('research')
      .eq('id', id)
      .eq('user_id', rep.userId)
      .maybeSingle(),
  ]);
  if (!resolved) notFound();

  const { session } = resolved;
  if (!hasConversation(session)) {
    return (
      <div className="pb-4">
        <h1 className="text-lg font-semibold">Lead review</h1>
        <p className="mt-2">{CONVERSATION_REQUIRED}</p>
        <Link
          className="mt-2 inline-flex min-h-11 items-center underline"
          href={`/sessions/${id}/edit`}
        >
          Edit conversation
        </Link>
      </div>
    );
  }

  // What is on the page right now — the starting point for an edit.
  const pitchOnPage = shownPitch(resolved);
  const awaitingApproval =
    !session.rep_pitch && heldForReview(resolved.rep.reviewBeforeLive, session);
  const safeNoteLive = resolved.view.state === 'failed' && !awaitingApproval;

  // The rep's judgement of the pitch the model wrote, if they have given one.
  const { data: rating } = session.generated_pitch
    ? await serviceClient()
        .from('pitch_ratings')
        .select('rating, reason')
        .eq('session_id', session.id)
        .eq('user_id', rep.userId)
        .eq('pitch', session.generated_pitch)
        .maybeSingle()
    : { data: null };

  const research = (stored?.research ?? null) as Partial<Research> | null;
  const guessedSite =
    research?.domainSource === 'guess' && typeof research.domain === 'string'
      ? research.domain
      : null;
  // Enrichment ran and found no site to research at all.
  const noSite = research !== null && !research.domain;

  const who = session.prospect_name?.trim().split(/\s+/)[0] ?? 'your prospect';

  return (
    <div className="pb-4">
      <header className={signal.captureHeader}>
        <Link href={`/sessions/${session.id}/edit`} aria-label="Back to lead details">
          ←
        </Link>
        <h1>Lead review</h1>
      </header>
      {session.prospect_name?.trim() ? (
        <p className="mt-1 text-xl font-semibold wrap-anywhere">{session.prospect_name}</p>
      ) : null}
      {session.prospect_company ? (
        <p className="text-ink-2 wrap-anywhere">{session.prospect_company}</p>
      ) : null}

      {safeNoteLive ? (
        <>
          <section className={signal.reviewCard} aria-labelledby="safe-note-heading">
            <h2 id="safe-note-heading" className="text-xl font-semibold">
              We sent your safe note
            </h2>
            <p className="text-ink-2 mt-1">
              Their page uses your standard note. You can keep it live or send an edit.
            </p>
          </section>
          <section className={`${signal.tile} mt-2`} aria-labelledby="live-note-heading">
            <h2 id="live-note-heading" className={signal.label}>
              Live now · Safe note
            </h2>
            <p className="mt-2 wrap-anywhere whitespace-pre-wrap">{pitchOnPage}</p>
          </section>
        </>
      ) : null}

      {guessedSite || noSite ? <WebsiteCheck sessionId={session.id} domain={guessedSite} /> : null}

      <PitchTools
        sessionId={session.id}
        shownPitch={pitchOnPage}
        edited={Boolean(session.rep_pitch)}
        safeNoteLive={safeNoteLive}
        unapprovedSafeNoteRevision={
          safeNoteLive &&
          session.enrichment_status === 'failed' &&
          session.pitch_approved_revision !== session.details_revision
            ? session.details_revision
            : null
        }
        canRate={Boolean(session.generated_pitch)}
        rating={rating ? { rating: rating.rating, reason: rating.reason } : null}
      />

      {resolved.rep.reviewBeforeLive && !session.rep_pitch ? (
        session.enrichment_status === 'completed' || session.enrichment_status === 'failed' ? (
          <ApprovePitch
            sessionId={session.id}
            approved={!awaitingApproval}
            seenRevision={session.details_revision}
            seenStatus={session.enrichment_status}
          />
        ) : (
          <p className="text-ink-3 mt-4 text-sm" role="status">
            Still writing this page. Refresh in a moment to read it, then approve.
          </p>
        )
      ) : null}

      <h2 className="mt-6 text-lg font-semibold">
        {awaitingApproval ? 'Preview before publishing' : `What ${who} sees`}
      </h2>
      <p className="text-ink-3 mt-1">Opening this preview won&rsquo;t record a view.</p>
      <div
        data-rep-preview
        className={`${prospectFonts} border-line shadow-lifted mt-3 overflow-hidden rounded-[28px] border`}
      >
        <ProspectView resolved={resolved} preview />
      </div>
    </div>
  );
}
