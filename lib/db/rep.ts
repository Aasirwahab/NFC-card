import 'server-only';
import { parseBookingUrl } from '@/lib/booking/link';
import { readMany, readOne } from './read';
import { serviceClient } from './service';
import type { Row } from './types';

/**
 * Reads for the authenticated rep app.
 *
 * Every query here is scoped by `user_id` in the query itself. The service role
 * bypasses RLS, so RLS is not a check on this path at all — it is the backstop
 * for a future where something else queries the database (§22.6).
 */

export type EventSummary = Pick<
  Row<'events'>,
  'id' | 'name' | 'event_date' | 'location' | 'next_card_sequence' | 'target_cards'
>;

export async function listEvents(userId: string): Promise<EventSummary[]> {
  const result = await serviceClient()
    .from('events')
    .select('id, name, event_date, location, next_card_sequence, target_cards')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  return readMany('rep events read', result);
}

/** The problems the rep has written a playbook entry for, oldest first, up to the 20 that Setup lists (the capture form's fallback chips). */
export async function listPlaybookProblems(userId: string): Promise<string[]> {
  const result = await serviceClient()
    .from('playbook_entries')
    .select('problem')
    .eq('user_id', userId)
    .order('created_at', { ascending: true })
    .limit(20);
  const rows = readMany('rep playbook read', result);
  return [...new Set(rows.map((e) => e.problem.trim()).filter(Boolean))];
}

/** The niches and quick-select problem sets configured for one event (§3). */
export type Niche = { name: string; problems: string[] };

export async function getEvent(
  userId: string,
  eventId: string,
): Promise<(EventSummary & { niches: Niche[] }) | null> {
  const result = await serviceClient()
    .from('events')
    .select('id, name, event_date, location, next_card_sequence, target_cards, niches')
    .eq('user_id', userId)
    .eq('id', eventId)
    .maybeSingle();

  const data = readOne('rep event read', result);
  if (!data) return null;

  return { ...data, niches: parseNiches(data.niches) };
}

/**
 * `events.niches` is jsonb, so it is whatever was written to it. Anything that
 * does not match the shape is dropped rather than rendered — a malformed niche
 * must not take the capture form down at an event.
 */
export function parseNiches(value: unknown): Niche[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((entry): Niche[] => {
    if (typeof entry !== 'object' || entry === null) return [];
    const name = (entry as { name?: unknown }).name;
    const problems = (entry as { problems?: unknown }).problems;
    if (typeof name !== 'string' || name.trim() === '') return [];

    return [
      {
        name,
        problems: Array.isArray(problems)
          ? problems.filter((p): p is string => typeof p === 'string' && p.trim() !== '')
          : [],
      },
    ];
  });
}

export type SessionListItem = Pick<
  Row<'sessions'>,
  | 'id'
  | 'event_id'
  | 'event_sequence_number'
  | 'colour_tag'
  | 'prospect_name'
  | 'prospect_company'
  | 'registered_at'
  | 'details_completed_at'
  | 'enrichment_status'
  | 'first_viewed_at'
  | 'linkedin_url'
  | 'prospect_email'
  | 'prospect_submitted_email'
  | 'prospect_submitted_phone'
> & {
  /** The card this lead belongs to: its printed code is the handle for the lead. */
  cards: { code: string } | null;
};

const SESSION_LIST_COLUMNS =
  'id, event_id, event_sequence_number, colour_tag, prospect_name, prospect_company, ' +
  'registered_at, details_completed_at, enrichment_status, first_viewed_at, ' +
  'linkedin_url, prospect_email, prospect_submitted_email, prospect_submitted_phone, cards(code)';

export type BoardSession = SessionListItem &
  Pick<
    Row<'sessions'>,
    'prospect_phone' | 'problems' | 'details_revision' | 'pitch_approved_revision'
  > & {
    has_rep_pitch: boolean;
    bookings: Pick<Row<'bookings'>, 'status'>[];
  };

export type SessionFilter = {
  eventId?: string;
  /** "tapped" / "not tapped" — the dashboard's most-used split (§15.2). */
  tapped?: boolean;
  enrichmentStatus?: Row<'sessions'>['enrichment_status'];
};

export function listSessions(
  userId: string,
  filter: SessionFilter & { board: true },
): Promise<BoardSession[]>;
export function listSessions(userId: string, filter?: SessionFilter): Promise<SessionListItem[]>;
export async function listSessions(
  userId: string,
  filter: SessionFilter & { board?: boolean } = {},
): Promise<SessionListItem[]> {
  let query = serviceClient()
    .from('sessions')
    .select(
      filter.board
        ? `${SESSION_LIST_COLUMNS}, prospect_phone, problems, details_revision, pitch_approved_revision, rep_pitch, bookings(status)`
        : SESSION_LIST_COLUMNS,
    )
    .eq('user_id', userId)
    .eq('status', 'active')
    .is('erasure_requested_at', null)
    .order('registered_at', { ascending: false });

  if (filter.eventId) query = query.eq('event_id', filter.eventId);
  if (filter.enrichmentStatus) query = query.eq('enrichment_status', filter.enrichmentStatus);
  if (filter.tapped === true) query = query.not('first_viewed_at', 'is', null);
  if (filter.tapped === false) query = query.is('first_viewed_at', null);

  if (filter.board) {
    const rows = readMany(
      'rep sessions read',
      await query.returns<(Omit<BoardSession, 'has_rep_pitch'> & { rep_pitch: string | null })[]>(),
    );
    return rows.map(({ rep_pitch, ...row }) => ({
      ...row,
      has_rep_pitch: Boolean(rep_pitch?.trim()),
    }));
  }
  return readMany('rep sessions read', await query.returns<SessionListItem[]>());
}

export async function listEventCountSessions(userId: string, eventId?: string) {
  const db = serviceClient();
  const pageSize = 500;
  const readPage = async (after?: string) => {
    let query = db
      .from('sessions')
      .select(
        'id, event_id, first_viewed_at, details_completed_at, enrichment_status, details_revision, pitch_approved_revision, rep_pitch, bookings(status)',
      )
      .eq('user_id', userId)
      .eq('status', 'active')
      .is('erasure_requested_at', null)
      .order('id')
      .limit(pageSize);
    if (eventId) query = query.eq('event_id', eventId);
    if (after) query = query.gt('id', after);
    return readMany('rep event count sessions read', await query);
  };

  let page = await readPage();
  const sessions = [...page];
  while (page.length === pageSize) {
    page = await readPage(page.at(-1)?.id);
    sessions.push(...page);
  }
  return sessions.map(({ rep_pitch, ...session }) => ({
    ...session,
    has_rep_pitch: Boolean(rep_pitch?.trim()),
  }));
}

/**
 * One session, for the add-details form. This is the ONE read that includes
 * `memorable_info`: the rep wrote it and needs to edit it (§10.2). It never
 * leaves the authenticated app.
 */
export async function getSessionForRep(
  userId: string,
  sessionId: string,
): Promise<Row<'sessions'> | null> {
  const result = await serviceClient()
    .from('sessions')
    .select('*')
    .eq('user_id', userId)
    .eq('id', sessionId)
    .is('erasure_requested_at', null)
    .maybeSingle();

  return readOne('rep session read', result);
}

/**
 * The rep's own live session, or null when it is not theirs, voided, or pending the
 * prospect's removal. Paid routes check this before spending the daily budget; the RPC that
 * follows refuses the same sessions again under the row lock.
 */
export async function liveRepSession(
  userId: string,
  sessionId: string,
): Promise<Pick<Row<'sessions'>, 'id' | 'details_completed_at'> | null> {
  return readOne(
    'live session read',
    await serviceClient()
      .from('sessions')
      .select('id, details_completed_at')
      .eq('id', sessionId)
      .eq('user_id', userId)
      .eq('status', 'active')
      .is('erasure_requested_at', null)
      .maybeSingle(),
  );
}

export async function getProfile(userId: string): Promise<Row<'profiles'> | null> {
  const result = await serviceClient().from('profiles').select('*').eq('id', userId).maybeSingle();
  return readOne('rep profile read', result);
}

export async function getBusinessProfile(userId: string): Promise<Row<'business_profiles'> | null> {
  const result = await serviceClient()
    .from('business_profiles')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  return readOne('rep business profile read', result);
}

/** A no-tap follow-up draft waiting for the rep to send by hand (§19.3). */
export type FollowupItem = {
  sessionId: string;
  channel: 'linkedin' | 'email' | 'none';
  text: string;
  prospectName: string | null;
  prospectCompany: string | null;
  linkedinUrl: string | null;
  prospectEmail: string | null;
  sequence: number;
  colour: string;
};

/**
 * Unsent drafts for live sessions that still haven't been opened.
 *
 * One query, not two: the draft row embeds its session (one-to-one), and the
 * ownership filter (`user_id`) sits on the embedded session. It used to read the
 * sessions first and the drafts second, which is a second round trip to the
 * database on the Today page.
 */
export async function listFollowups(userId: string, eventId?: string): Promise<FollowupItem[]> {
  const query = serviceClient()
    .from('followup_drafts')
    .select(
      'session_id, channel, draft_text, sessions!inner(prospect_name, prospect_company, linkedin_url, prospect_email, event_sequence_number, colour_tag)',
    )
    .eq('sessions.user_id', userId)
    .eq('sessions.status', 'active')
    .is('sessions.erasure_requested_at', null)
    .is('sessions.first_viewed_at', null)
    .is('sent_at', null)
    .order('generated_at', { ascending: true });

  if (eventId) query.eq('sessions.event_id', eventId);
  return readMany('rep follow-ups read', await query).flatMap((d) => {
    const s = d.sessions;
    if (!s) return [];
    return [
      {
        sessionId: d.session_id,
        channel: d.channel as FollowupItem['channel'],
        text: d.draft_text,
        prospectName: s.prospect_name,
        prospectCompany: s.prospect_company,
        linkedinUrl: s.linkedin_url,
        prospectEmail: s.prospect_email,
        sequence: s.event_sequence_number,
        colour: s.colour_tag,
      },
    ];
  });
}

export type SetupProgress = {
  photo: boolean;
  business: boolean;
  booking: boolean;
  playbook: boolean;
  tapTested: boolean;
};

/** What the rep has done to get ready: drives the first-run checklist. */
export async function getSetupProgress(userId: string): Promise<SetupProgress> {
  const db = serviceClient();
  const [profileResult, businessResult, playbook, tapped] = await Promise.all([
    db.from('profiles').select('photo_url, booking_url, pitch_hook').eq('id', userId).maybeSingle(),
    db.from('business_profiles').select('tagline, services').eq('user_id', userId).maybeSingle(),
    db.from('playbook_entries').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    // A registration can come from a physical card or a scanned Phone Card QR.
    db.from('sessions').select('id', { count: 'exact', head: true }).eq('user_id', userId),
  ]);
  const profile = readOne('rep setup profile read', profileResult);
  const business = readOne('rep setup business read', businessResult);
  readOne('rep setup playbook count', playbook);
  readOne('rep setup tap count', tapped);
  return {
    photo: Boolean(profile?.photo_url?.trim()),
    business: Boolean(
      business?.tagline?.trim() ||
      business?.services.some((service) => service.trim()) ||
      profile?.pitch_hook?.trim(),
    ),
    booking: Boolean(parseBookingUrl(profile?.booking_url)),
    playbook: (playbook.count ?? 0) > 0,
    tapTested: (tapped.count ?? 0) > 0,
  };
}
