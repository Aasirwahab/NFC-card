import { ProspectRequestInbox } from '@/components/prospect-request-inbox';
import { SharedDetailsList } from '@/components/shared-details';
import { getStaff } from '@/lib/auth/staff';
import { listUpcomingBookings } from '@/lib/db/bookings';
import { formatInZone } from '@/lib/booking/upcoming';
import { listCardLeads } from '@/lib/db/card-leads';
import { listProspectRequests } from '@/lib/db/requests';
import { listProspectRemovals } from '@/lib/db/removals';
import { z } from 'zod';
import Link from 'next/link';
import styles from '@/app/ui-slice.module.css';
import { EmailAlertsNotice } from '@/components/email-alerts-notice';
import { FirstRunChecklist } from '@/components/first-run-checklist';
import { FollowupCard } from '@/components/followup-card';
import {
  getProfile,
  getSetupProgress,
  listEvents,
  listFollowups,
  listSessions,
} from '@/lib/db/rep';
import { requireRep } from '@/lib/db/server';
import { readOne } from '@/lib/db/read';
import { serviceClient } from '@/lib/db/service';
import { firstLeadSteps } from '@/lib/rep/onboarding';
import { RestoreProspect } from './restore-prospect';
import { activeBoardEvent, boardDate } from '@/lib/rep/board';
import { Board } from './board';

export const metadata = { title: 'Board' };
export const dynamic = 'force-dynamic';

export default async function DashboardPage({ searchParams }: PageProps<'/dashboard'>) {
  const rep = await requireRep();
  const { event, filter } = await searchParams;
  const eventId = z.uuid().safeParse(event).data;

  const [events, profile] = await Promise.all([listEvents(rep.userId), getProfile(rep.userId)]);
  let timezone = profile?.timezone ?? 'UTC';
  const now = new Date();
  let today: string;
  try {
    today = boardDate(now, timezone);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    timezone = 'UTC';
    today = boardDate(now, timezone);
  }
  const boardEventId =
    event === 'all' ? undefined : (eventId ?? activeBoardEvent(events, today)?.id);

  // Core reads throw (the error boundary handles them). The four optional panels
  // degrade on their own: a failure shows a notice in that panel, not a 500.
  const [sessions, allFollowups, progress, requestsRead, sharedRead, bookingsRead, removalsRead] =
    await Promise.all([
      listSessions(rep.userId, { eventId: boardEventId, board: true }),
      listFollowups(rep.userId, boardEventId),
      getSetupProgress(rep.userId),
      panel('requests', () => listProspectRequests(rep.userId, undefined, boardEventId)),
      panel('card_leads', () => listCardLeads(rep.userId)),
      panel('bookings', async () => listUpcomingBookings(rep.userId, Boolean(await getStaff()))),
      panel('removals', () => listProspectRemovals(rep.userId)),
    ]);
  const requests = requestsRead.ok ? requestsRead.value : [];
  const sharedDetails = sharedRead.ok ? sharedRead.value : [];
  const bookings = bookingsRead.ok ? bookingsRead.value : [];
  const removals = removalsRead.ok ? removalsRead.value : [];
  // A failed panel may still contain leads or actions for this rep.
  const anyPanelFailed = [requestsRead, sharedRead, bookingsRead, removalsRead].some(
    (read) => !read.ok,
  );
  const empty =
    !sessions.length &&
    !requests.length &&
    !sharedDetails.length &&
    !bookings.length &&
    !removals.length &&
    !anyPanelFailed;
  const firstRun = empty && (!boardEventId || !(await hasLeadsInOtherEvents(rep.userId)));
  const shown = new Set(sessions.map((s) => s.id));
  const requested = new Set(requests.map((request) => request.sessionId));
  const followups = allFollowups.filter(
    (f) => shown.has(f.sessionId) && !requested.has(f.sessionId),
  );

  return (
    <div>
      <Board
        sessions={sessions}
        events={events}
        eventId={boardEventId}
        filter={filter}
        timezone={timezone}
        now={now}
        reviewBeforeLive={profile?.review_before_live ?? false}
      />
      {firstRun ? <FirstRunChecklist steps={firstLeadSteps(profile, progress)} /> : null}
      {empty && !firstRun ? <p className="mt-3">No leads for this event yet.</p> : null}

      <EmailAlertsNotice />

      {requestsRead.ok ? (
        <ProspectRequestInbox
          key={boardEventId ?? 'all'}
          initial={requests}
          eventId={boardEventId}
        />
      ) : (
        <PanelError label="Requests" />
      )}

      {sharedRead.ok ? (
        <SharedDetailsList initial={sharedDetails} />
      ) : (
        <PanelError label="Shared details" />
      )}

      {!removalsRead.ok ? <PanelError label="Prospect removals" /> : null}
      {removals.length > 0 ? (
        <section className="mt-4" aria-label="Prospect removals">
          <h2 className="text-ink text-base font-semibold">Prospect removals</h2>
          <ul className="text-ink-2 mt-2 flex flex-col gap-1.5 text-sm">
            {removals.map((removal) => (
              <li key={removal.id}>
                {removal.status === 'pending'
                  ? 'Prospect details hidden'
                  : removal.status === 'restored'
                    ? 'Prospect page restored'
                    : 'Prospect details erased'}
                {removal.eventName ? ` (${removal.eventName})` : ''} ·{' '}
                {formatInZone(removal.removedAt, timezone)}
                {removal.status === 'pending' ? (
                  <>
                    {removal.restorable ? (
                      <>
                        {' · Permanently deleted after seven days.'}
                        <RestoreProspect id={removal.id} />
                      </>
                    ) : (
                      ' · Awaiting permanent deletion.'
                    )}
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {!bookingsRead.ok ? <PanelError label="Upcoming bookings" /> : null}
      {bookings.length > 0 ? (
        <section className="mt-4">
          <h2 className="text-ink text-base font-semibold">
            Upcoming bookings · {bookings.length}
          </h2>
          <ul className="mt-2 flex flex-col gap-1.5 text-sm">
            {bookings.map((b) => (
              <li key={b.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="text-ink">{b.name ?? b.email ?? 'Someone'}</span>
                <span className="text-ink-2">
                  {formatInZone(b.startsAt, timezone)}
                  {b.sessionId ? (
                    <>
                      {' · '}
                      <Link
                        href={`/sessions/${b.sessionId}/edit`}
                        className="underline underline-offset-2"
                      >
                        Conversation
                      </Link>
                    </>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {!firstRun && !progress.booking ? (
        <aside className={styles.bookingWarning}>
          <Link href="/settings/card#booking_url">
            Add a booking link before you hand out cards
          </Link>
        </aside>
      ) : null}

      {followups.length > 0 ? (
        <section className="mt-5">
          <h2 className="text-ink text-base font-semibold">Unopened cards · {followups.length}</h2>
          <p className="text-ink-3 mt-1">
            Follow-up drafts for cards that haven&rsquo;t been opened after a day.
          </p>
          <div className="mt-2.5 flex flex-col">
            {followups.map((item) => (
              <FollowupCard key={item.sessionId} item={item} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

type PanelRead<T> = { ok: true; value: T } | { ok: false };

/** An optional panel's read: a failure is logged and shown as a notice, never thrown. */
async function panel<T>(tag: string, read: () => Promise<T>): Promise<PanelRead<T>> {
  try {
    return { ok: true, value: await read() };
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'dashboard_panel_failed',
        panel: tag,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return { ok: false };
  }
}

function PanelError({ label }: { label: string }) {
  return (
    <section className="mt-4" aria-label={label} role="status">
      <h2 className="text-ink text-base font-semibold">{label}</h2>
      <p className="text-ink-3 mt-1 text-sm">Couldn&rsquo;t load this right now.</p>
    </section>
  );
}

async function hasLeadsInOtherEvents(userId: string): Promise<boolean> {
  const result = await serviceClient()
    .from('sessions')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('status', 'active')
    .is('erasure_requested_at', null);
  readOne('rep lead count', result);
  return (result.count ?? 0) > 0;
}
