import { ProspectRequestInbox } from '@/components/prospect-request-inbox';
import { latestRequestStatus, listProspectRequests } from '@/lib/db/requests';
import { parseContactFormAnswers } from '@/lib/domain/contact-form';
import { notFound } from 'next/navigation';
import { eventHasProblems } from '@/lib/capture/chips';
import {
  getEvent,
  getSessionForRep,
  getProfile,
  listEvents,
  listPlaybookProblems,
} from '@/lib/db/rep';
import { serviceClient } from '@/lib/db/service';
import { env } from '@/lib/env';
import { chatUsesMock, visionModel } from '@/lib/ai/models';
import { requireRep } from '@/lib/db/server';
import { DetailsForm } from './details-form';
import { MarkBooked } from './mark-booked';
import { formatInZone } from '@/lib/booking/upcoming';
import { parseBookingUrl } from '@/lib/booking/link';
import { isUuid } from '@/lib/domain/ids';
import { boardDateContext, relativeTime } from '@/lib/rep/board';

export const metadata = { title: 'Add details' };
export const dynamic = 'force-dynamic';

/**
 * Phase two of capture (spec §10.2): the rep steps aside and fills this in,
 * minutes after the handover. This is where the full capture form lives — not at
 * the table.
 *
 * Sessions can be reopened and edited at any time, before or after the prospect
 * taps. There is no "locked after save".
 */
export default async function EditSessionPage({
  params,
  searchParams,
}: PageProps<'/sessions/[id]/edit'>) {
  const rep = await requireRep();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { registered } = await searchParams;

  const session = await getSessionForRep(rep.userId, id);
  if (!session) notFound();

  const [
    event,
    events,
    { data: card },
    playbookProblems,
    requests,
    requestStatus,
    profile,
    { data: bookings },
  ] = await Promise.all([
    getEvent(rep.userId, session.event_id),
    listEvents(rep.userId),
    session.card_id
      ? serviceClient()
          .from('cards')
          .select('code')
          .eq('id', session.card_id)
          .eq('user_id', rep.userId)
          .maybeSingle()
      : { data: null },
    // Fetched alongside the rest rather than after: whether it is needed depends on
    // the event, and a wasted small query costs less than a second round trip.
    listPlaybookProblems(rep.userId),
    listProspectRequests(rep.userId, id).catch(() => []),
    latestRequestStatus(rep.userId, id),
    getProfile(rep.userId),
    // Owned: getSessionForRep above already proved the session is this rep's.
    serviceClient()
      .from('bookings')
      .select('id, provider, starts_at')
      .eq('session_id', id)
      .in('status', ['confirmed', 'rescheduled'])
      .order('created_at')
      .limit(1),
  ]);

  // No problems on the event (Unsorted, or none set up): offer the rep's playbook problems instead.
  const fallbackProblems = eventHasProblems(event?.niches ?? []) ? [] : playbookProblems;

  const shared = [
    ...(session.prospect_submitted_email
      ? [{ label: 'Email', value: session.prospect_submitted_email }]
      : []),
    ...(session.prospect_submitted_phone
      ? [{ label: 'Phone', value: session.prospect_submitted_phone }]
      : []),
    ...parseContactFormAnswers(session.prospect_form_answers),
  ];
  const now = new Date();
  const { timezone } = boardDateContext(now, profile?.timezone ?? 'UTC');
  const cardActivity = session.first_viewed_at
    ? `Tapped ${relativeTime(session.first_viewed_at, now)}`
    : session.registered_by === 'manual'
      ? 'Linked'
      : `Linked ${relativeTime(session.registered_at, now)}`;
  // Cal.com tells us about its own bookings. Anyone else (or no link) marks a lead booked by hand.
  const activeBooking = bookings?.[0] ?? null;
  const linkKind = parseBookingUrl(profile?.booking_url)?.kind;
  const showBooking = linkKind !== 'cal' || activeBooking?.provider === 'manual';
  const booked = activeBooking
    ? {
        id: activeBooking.id,
        manual: activeBooking.provider === 'manual',
        label: activeBooking.starts_at
          ? formatInZone(activeBooking.starts_at, timezone)
          : 'date not set',
      }
    : null;
  return (
    <div>
      <div>
        <DetailsForm
          session={session}
          niches={event?.niches ?? []}
          fallbackProblems={fallbackProblems}
          eventName={event?.name ?? null}
          cardCode={card?.code ?? ''}
          cardActivity={card?.code ? cardActivity : undefined}
          timeZone={timezone}
          events={events.map((e) => ({ id: e.id, name: e.name }))}
          lookupEnabled={Boolean(env.SEARCH_PROVIDER)}
          scanEnabled={visionModel() !== null}
          aiEnabled={!chatUsesMock()}
          justRegistered={registered === '1'}
        >
          {showBooking ? <MarkBooked sessionId={id} booked={booked} /> : null}
          <ProspectRequestInbox initial={requests} sessionId={id} />
          {requestStatus?.status === 'done' || requestStatus?.status === 'withdrawn' ? (
            <p className="text-ink-2 my-3 text-sm">
              {requestStatus.kind === 'call' ? 'Call request' : 'Details request'}{' '}
              {requestStatus.status === 'done' ? 'completed' : 'withdrawn'}.
            </p>
          ) : null}
          {shared.length ? (
            <section className="border-line bg-surface my-4 rounded-xl border p-4">
              <h2 className="text-ink font-semibold">Shared by the prospect</h2>
              <dl className="mt-2 space-y-2 text-sm wrap-anywhere">
                {shared.map(({ label, value }, index) => (
                  <div key={index}>
                    <dt className="text-ink-2 font-medium">{label}</dt>
                    <dd className="text-ink whitespace-pre-wrap">{value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}
        </DetailsForm>
      </div>
    </div>
  );
}
