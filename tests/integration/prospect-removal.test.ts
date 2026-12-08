import { afterAll, beforeAll, expect, it } from 'vitest';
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
  const {
    rows: [session],
  } = await db.query<{ card_id: string }>('select card_id from public.sessions where id = $1', [
    sessionId,
  ]);
  return { sessionId, userId, cardId: session!.card_id };
}

async function remove(sessionId: string, userId: string, proof: string, visitorHash?: string) {
  await db.query('select public.prospect_remove_session($1, $2, $3, $4)', [
    sessionId,
    userId,
    proof,
    visitorHash ?? null,
  ]);
}

async function notice(userId: string) {
  const { rows } = await db.query<{ id: string; status: string; session_id: string | null }>(
    'select id, status, session_id from public.prospect_removals where user_id = $1',
    [userId],
  );
  expect(rows).toHaveLength(1);
  return rows[0]!;
}

async function restore(noticeId: string, userId: string) {
  const { rows } = await db.query<{ restored: boolean }>(
    'select public.restore_prospect_removal($1, $2) as restored',
    [noticeId, userId],
  );
  return rows[0]?.restored;
}

it('hides immediately, keeps the session, and only lets the owning rep restore it', async () => {
  const { sessionId, userId, cardId } = await register();
  await remove(sessionId, userId, 'first_visit');
  await remove(sessionId, userId, 'first_visit');
  const pending = await notice(userId);
  expect(pending).toMatchObject({ status: 'pending', session_id: sessionId });
  const { rows } = await db.query(
    'select prospect_details_removed from public.cards where id = $1',
    [cardId],
  );
  expect(rows).toEqual([{ prospect_details_removed: true }]);

  const other = await seedFixture(db, { cards: 0 });
  expect(await restore(pending.id, other.userId)).toBe(false);
  expect(await restore(pending.id, userId)).toBe(true);
  expect(await notice(userId)).toMatchObject({ status: 'restored', session_id: null });
  expect(
    (
      await db.query(
        'select erasure_requested_at, prospect_details_removed from public.sessions join public.cards on cards.id = sessions.card_id where sessions.id = $1',
        [sessionId],
      )
    ).rows,
  ).toEqual([{ erasure_requested_at: null, prospect_details_removed: false }]);
});

it('purges pending sessions after seven days even with confirmed bookings', async () => {
  const { sessionId, userId } = await register();
  const uid = crypto.randomUUID();
  await db.query(
    "select public.record_booking($1, 'confirmed', $2, now(), 'visitor@example.com', 'Visitor', null)",
    [uid, sessionId],
  );
  await remove(sessionId, userId, 'first_visit');

  await db.exec("select public.purge_expired_sessions(12, now() + interval '6 days')");
  expect((await notice(userId)).status).toBe('pending');
  await db.exec("select public.purge_expired_sessions(12, now() + interval '8 days')");
  expect(await notice(userId)).toMatchObject({ status: 'erased', session_id: null });
  expect(
    (await db.query('select id from public.sessions where id = $1', [sessionId])).rows,
  ).toEqual([]);

  await db.query(
    "select public.record_booking($1, 'cancelled', null, null, 'visitor@example.com', 'Visitor', null)",
    [uid],
  );
  // A late delivery for the erased session may keep the slot, but never the attendee's details.
  expect(
    (
      await db.query(
        'select session_id, prospect_email, prospect_name from public.bookings where provider_event_id = $1',
        [uid],
      )
    ).rows,
  ).toEqual([{ session_id: null, prospect_email: null, prospect_name: null }]);
});

it('refuses restoration after the deadline even before the purge runs', async () => {
  const { sessionId, userId } = await register();
  await remove(sessionId, userId, 'first_visit');
  await db.query(
    "update public.sessions set erasure_requested_at = now() - interval '7 days' where id = $1",
    [sessionId],
  );
  expect(await restore((await notice(userId)).id, userId)).toBe(false);
});

it('erases answers-cookie sessions immediately and only removes leads with matching proof', async () => {
  const { sessionId, userId, cardId } = await register();
  const hash = 'a'.repeat(64);
  await db.query('update public.sessions set prospect_answer_token_hash = $2 where id = $1', [
    sessionId,
    hash,
  ]);
  for (const [email, proof] of [
    ['mine@example.com', hash],
    ['other@example.com', 'b'.repeat(64)],
  ]) {
    await db.query(
      "select public.save_card_lead($1, $2, 'Visitor', $3, null, null, null, false, 'v1', true, $4)",
      [cardId, userId, email, proof],
    );
  }
  await remove(sessionId, userId, 'answers');
  expect(await notice(userId)).toMatchObject({ status: 'erased', session_id: null });
  expect(
    (await db.query('select id from public.sessions where id = $1', [sessionId])).rows,
  ).toEqual([]);
  expect(
    (await db.query('select email from public.card_leads where card_id = $1', [cardId])).rows,
  ).toEqual([{ email: 'other@example.com' }]);
});
