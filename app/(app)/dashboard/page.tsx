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
import { ShowQr } from '@/components/show-qr';
import { CardCodeLookup } from '@/components/card-code-lookup';
import { EmailAlertsNotice } from '@/components/email-alerts-notice';
import { FirstRunChecklist } from '@/components/first-run-checklist';
import { TapGuide } from '@/components/tap-guide';
import { SessionRow } from '@/components/session-row';
import { FollowupCard } from '@/components/followup-card';
import {
  getProfile,
  getSetupProgress,
  listEvents,
  listFollowups,
  listSessions,
  type SessionListItem,
} from '@/lib/db/rep';
import { requireRep } from '@/lib/db/server';
import { RestoreProspect } from './restore-prospect';

export const metadata = { title: 'Today' };
export const dynamic = 'force-dynamic';

/**
 * The dashboard (spec §15.2, §19.3).
 *
 * A card code box sits at the top: the backup when a tap will not read, and how a
 * card handed over untapped is completed later. Then groups, in the order a rep actually needs them:
 *
 *   1. NEEDS DETAILS   — registered at the table, never filled in. The most
 *                        time-sensitive group: the conversation is still fresh.
 *   2. NO WAY TO REACH — details saved, but neither LinkedIn nor email. The spec
 *                        is explicit that this case is SURFACED, not hidden: it is
 *                        the feedback loop that makes reps capture a LinkedIn URL
 *                        next time (§19.3).
 *   3. FOLLOW UP       — a day on and still not opened: a draft to send by hand
 *                        (§19.3). Never mentions that they haven't opened it.
 *   4. EVERYTHING ELSE — newest first.
 */
export default async function DashboardPage({ searchParams }: PageProps<'/dashboard'>) {
  const rep = await requireRep();
  const { event } = await searchParams;
  const eventId = z.uuid().safeParse(event).data;

  // Core reads throw (the error boundary handles them). The four optional panels
  // degrade on their own: a failure shows a notice in that panel, not a 500.
  const [
    events,
    sessions,
    allFollowups,
    progress,
    requestsRead,
    sharedRead,
    bookingsRead,
    removalsRead,
    profile,
  ] = await Promise.all([
    listEvents(rep.userId),
    listSessions(rep.userId, { eventId }),
    listFollowups(rep.userId),
    getSetupProgress(rep.userId),
    panel('requests', () => listProspectRequests(rep.userId, undefined, eventId)),
    panel('card_leads', () => listCardLeads(rep.userId)),
    panel('bookings', async () => listUpcomingBookings(rep.userId, Boolean(await getStaff()))),
    panel('removals', () => listProspectRemovals(rep.userId)),
    getProfile(rep.userId),
  ]);
  const requests = requestsRead.ok ? requestsRead.value : [];
  const sharedDetails = sharedRead.ok ? sharedRead.value : [];
  const bookings = bookingsRead.ok ? bookingsRead.value : [];
  const removals = removalsRead.ok ? removalsRead.value : [];
  // "All caught up" and the empty state must not claim nothing is there when a panel failed.
  const anyPanelFailed = [requestsRead, sharedRead, bookingsRead, removalsRead].some(
    (read) => !read.ok,
  );
  const timezone = profile?.timezone ?? 'UTC';
  const shown = new Set(sessions.map((s) => s.id));
  const requested = new Set(requests.map((request) => request.sessionId));
  const followups = allFollowups.filter(
    (f) => shown.has(f.sessionId) && !requested.has(f.sessionId),
  );

  const needsDetails = sessions.filter((s) => !s.details_completed_at);
  const hasContact = (s: SessionListItem) =>
    s.linkedin_url || s.prospect_email || s.prospect_submitted_email || s.prospect_submitted_phone;
  const noChannel = sessions.filter((s) => s.details_completed_at && !hasContact(s));
  const rest = sessions.filter((s) => s.details_completed_at && hasContact(s));

  const tapped = sessions.filter((s) => s.first_viewed_at).length;

  return (
    <div className={`${styles.surface} ${styles.repSurface} ${styles.today}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h1 className={styles.todayTitle}>Today</h1>
        <p className="text-ink-3 font-mono text-[11px]">
          {sessions.length} lead{sessions.length === 1 ? '' : 's'} · {tapped} tapped
        </p>
      </div>

      <section className="mt-4 mb-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <ShowQr />
          <p className="text-ink-2 text-sm">
            With a physical card? Tap it or enter its printed code.
          </p>
        </div>
        <CardCodeLookup className={styles.cardLookup} />
      </section>

      {needsDetails.length > 0 ? (
        <>
          <p className={styles.headline}>
            {needsDetails.length} card{needsDetails.length === 1 ? '' : 's'} <br />
            need{needsDetails.length === 1 ? 's' : ''} you.
          </p>
          <p className="text-ink-3 mt-3 text-sm">Say it now, while you still remember the room.</p>
        </>
      ) : requests.length === 0 &&
        sharedDetails.length === 0 &&
        followups.length === 0 &&
        !anyPanelFailed ? (
        <p className={styles.headline}>All caught up.</p>
      ) : null}

      {needsDetails.length > 0 ? (
        <div className="mb-6">
          <Group
            title="Resume capture"
            hint="Fill these in while you still remember the conversation."
            sessions={needsDetails}
          />
        </div>
      ) : null}

      <EmailAlertsNotice />

      {requestsRead.ok ? (
        <ProspectRequestInbox key={eventId ?? 'all'} initial={requests} eventId={eventId} />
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

      {!progress.booking ? (
        <aside className={styles.bookingWarning}>
          <Link href="/settings#booking_url">Add a booking link before you hand out cards</Link>
        </aside>
      ) : null}

      <FirstRunChecklist progress={progress} />

      {events.length > 1 ? <EventFilter events={events} selected={eventId} /> : null}

      {sessions.length === 0 ? (
        requests.length === 0 && sharedDetails.length === 0 && !anyPanelFailed ? (
          <EmptyState />
        ) : null
      ) : (
        <div className="mt-5 flex flex-col gap-6">
          <Group
            title="Add a way to reach them"
            hint="Open the contact and add LinkedIn or email so you can follow up."
            sessions={noChannel}
            tone="warn"
          />

          {followups.length > 0 ? (
            <section>
              <h2 className="text-ink text-base font-semibold">Follow up · {followups.length}</h2>
              <p className="text-ink-3 mt-1 text-[13px] leading-snug">
                A day on and they haven&rsquo;t opened their card. A note to send yourself. It
                follows up on the conversation and says nothing about the card.
              </p>
              <div className="mt-2.5 flex flex-col">
                {followups.map((item) => (
                  <FollowupCard key={item.sessionId} item={item} />
                ))}
              </div>
            </section>
          ) : null}

          <Group title="Everything else" sessions={rest} />
        </div>
      )}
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

function Group({
  title,
  hint,
  sessions,
  tone,
}: {
  title: string;
  hint?: string;
  sessions: SessionListItem[];
  tone?: 'warn';
}) {
  if (sessions.length === 0) return null;

  return (
    <section>
      <h2 className={`text-base font-semibold ${tone === 'warn' ? 'text-warn' : 'text-ink'}`}>
        {title} · {sessions.length}
      </h2>
      {hint ? <p className="text-ink-3 mt-1 text-[13px] leading-snug">{hint}</p> : null}

      <div className="mt-2.5 flex flex-col">
        {sessions.map((session) => (
          <SessionRow key={session.id} session={session} />
        ))}
      </div>
    </section>
  );
}

function EventFilter({
  events,
  selected,
}: {
  events: { id: string; name: string }[];
  selected: string | undefined;
}) {
  return (
    <div className="-mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1">
      <FilterChip href="/dashboard" label="All" active={!selected} />
      {events.map((event) => (
        <FilterChip
          key={event.id}
          href={`/dashboard?event=${event.id}`}
          label={event.name}
          active={selected === event.id}
        />
      ))}
    </div>
  );
}

function FilterChip({ href, label, active }: { href: string; label: string; active: boolean }) {
  return (
    <Link
      href={href}
      className={`inline-flex min-h-11 shrink-0 items-center rounded-full border px-3 text-sm whitespace-nowrap ${
        active
          ? 'border-accent bg-accent-soft text-accent'
          : 'border-line bg-surface text-ink-2 [@media(hover:hover)_and_(pointer:fine)]:hover:border-accent/40'
      }`}
    >
      {label}
    </Link>
  );
}

function EmptyState() {
  return (
    <div className="border-line bg-surface mt-6 rounded-xl border border-dashed p-6">
      <p className="text-ink text-center font-medium">No contacts yet</p>
      <p className="text-ink-2 mx-auto mt-1.5 max-w-sm text-center text-sm">
        Hand a card over. Anyone who taps it, and any card you tap yourself, shows up here.
      </p>
      <TapGuide />
    </div>
  );
}
