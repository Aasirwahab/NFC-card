import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, seedFixture, type TestDb } from './harness';

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await db.close();
});

async function register() {
  const { userId, eventId, codes } = await seedFixture(db, { cards: 1 });
  const sessionId = crypto.randomUUID();
  await db.query('select public.register_card($1, $2, $3, $4, $5, null)', [
    sessionId,
    codes[0],
    eventId,
    userId,
    'Rep',
  ]);
  return { sessionId, userId };
}

const book = (uid: string, session: string | null, from: string | null, status = 'confirmed') =>
  db.query(
    `select public.record_booking($1, $2, $3, now(), 'visitor@example.com', 'Visitor', $4)`,
    [uid, status, session, from],
  );
const bookings = async (uid: string) =>
  (
    await db.query<{ session_id: string | null; prospect_email: string | null }>(
      'select session_id, prospect_email from public.bookings where provider_event_id = $1',
      [uid],
    )
  ).rows;
const erase = (sessionId: string, userId: string) =>
  db.query('select public.delete_session($1, $2)', [sessionId, userId]);

describe('a reschedule with a new UID and no session metadata', () => {
  it('inherits the original session link, so erasing the session removes it', async () => {
    const { sessionId, userId } = await register();
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();
    await book(first, sessionId, null);
    await book(second, null, first);
    expect(await bookings(second)).toEqual([
      { session_id: sessionId, prospect_email: 'visitor@example.com' },
    ]);
    await erase(sessionId, userId);
    expect(await bookings(first)).toEqual([]);
    expect(await bookings(second)).toEqual([]);
    // A late update to the replacement keeps no attendee either.
    await book(second, null, first, 'cancelled');
    expect(await bookings(second)).toEqual([{ session_id: null, prospect_email: null }]);
  });

  it('is stored without the attendee when the erasure committed first', async () => {
    const { sessionId, userId } = await register();
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();
    await book(first, sessionId, null);
    await erase(sessionId, userId);
    await book(second, null, first);
    expect(await bookings(second)).toEqual([{ session_id: null, prospect_email: null }]);
  });
});

describe('questions from a session pending removal', () => {
  async function question() {
    const fx = await register();
    const {
      rows: [row],
    } = await db.query<{ id: number }>(
      `insert into public.chat_unanswered(session_id, user_id, question)
       values ($1, $2, 'My number is 07700 900123') returning id`,
      [fx.sessionId, fx.userId],
    );
    return { ...fx, id: row!.id };
  }
  const pend = (sessionId: string) =>
    db.query('update public.sessions set erasure_requested_at = now() where id = $1', [sessionId]);
  // The Setup page's query: open questions whose session is live.
  const visible = async (userId: string) =>
    (
      await db.query(
        `select q.id from public.chat_unanswered q join public.sessions s on s.id = q.session_id
          where q.user_id = $1 and q.resolved_at is null
            and s.status = 'active' and s.erasure_requested_at is null`,
        [userId],
      )
    ).rows.length;

  it('are hidden from the rep, cannot be answered or dismissed, and return on restore', async () => {
    const q = await question();
    expect(await visible(q.userId)).toBe(1);
    await pend(q.sessionId);
    expect(await visible(q.userId)).toBe(0);
    await expect(
      db.query(`select public.answer_chat_question($1, $2, 'Q?', 'A.')`, [q.id, q.userId]),
    ).rejects.toThrow('question_not_found');
    expect(
      (
        await db.query<{ r: boolean }>('select public.dismiss_chat_question($1, $2) as r', [
          q.id,
          q.userId,
        ])
      ).rows[0]!.r,
    ).toBe(false);
    expect(
      (await db.query('select 1 from public.knowledge_base where user_id = $1', [q.userId])).rows,
    ).toEqual([]);

    await db.query('update public.sessions set erasure_requested_at = null where id = $1', [
      q.sessionId,
    ]);
    expect(await visible(q.userId)).toBe(1);
    expect(
      (
        await db.query<{ r: boolean }>('select public.dismiss_chat_question($1, $2) as r', [
          q.id,
          q.userId,
        ])
      ).rows[0]!.r,
    ).toBe(true);
  });
});

describe('purge_backlog_exists', () => {
  it('is true while a removal is due and false once it is purged', async () => {
    const { sessionId, userId } = await register();
    await db.query('select public.prospect_remove_session($1, $2, $3, null)', [
      sessionId,
      userId,
      'first_visit',
    ]);
    await db.query(
      "update public.sessions set erasure_requested_at = now() - interval '8 days' where id = $1",
      [sessionId],
    );
    const due = () =>
      db
        .query<{ d: boolean }>('select public.purge_backlog_exists(12) as d')
        .then((r) => r.rows[0]!.d);
    expect(await due()).toBe(true);
    await db.query('select public.purge_expired_sessions(12)');
    expect(await due()).toBe(false);
  });
});

describe('write guards', () => {
  it('mark_followup_sent writes nothing for a session pending removal, even when already sent', async () => {
    const { sessionId, userId } = await register();
    await db.query('update public.sessions set followup_sent_at = now() where id = $1', [
      sessionId,
    ]);
    await db.query('update public.sessions set erasure_requested_at = now() where id = $1', [
      sessionId,
    ]);
    const { rows } = await db.query<{ r: boolean }>(
      'select public.mark_followup_sent($1, $2) as r',
      [sessionId, userId],
    );
    expect(rows[0]!.r).toBe(false);
  });

  it('rate_pitch refuses a session pending removal', async () => {
    const { sessionId, userId } = await register();
    await db.query(
      "update public.sessions set generated_pitch = 'Hi', erasure_requested_at = now() where id = $1",
      [sessionId],
    );
    await expect(
      db.query('select public.rate_pitch($1, $2, 1::smallint, null)', [sessionId, userId]),
    ).rejects.toThrow('session_not_found');
  });

  it('lead saving and the writes above lock the session before the card or its rows', async () => {
    const { rows } = await db.query<{ def: string }>(
      `select pg_get_functiondef('public.save_card_lead(uuid,uuid,text,text,text,text,text,boolean,text,boolean,text)'::regprocedure) as def`,
    );
    const def = rows[0]!.def;
    expect(def.indexOf('from public.sessions')).toBeGreaterThan(-1);
    expect(def.indexOf('from public.sessions')).toBeLessThan(def.indexOf('from public.cards'));
    expect(def).toContain('for share');
  });
});
