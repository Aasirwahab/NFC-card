import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createTestDb, seedFixture } from './harness';

async function setup(db: Awaited<ReturnType<typeof createTestDb>>) {
  const { userId, eventId, codes } = await seedFixture(db, { cards: 1 });
  const sessionId = crypto.randomUUID();
  await db.query("select public.register_card($1, $2, $3, $4, 'Rep', null)", [
    sessionId,
    codes[0],
    eventId,
    userId,
  ]);
  const other = crypto.randomUUID();
  await db.query('insert into auth.users(id, email) values ($1, $2)', [other, 'o@x.test']);
  return { userId, sessionId, other };
}
const set = (
  db: Awaited<ReturnType<typeof createTestDb>>,
  s: string,
  u: string,
  c: string | null,
) =>
  db
    .query<{ ok: boolean }>('select public.set_preferred_channel($1, $2, $3) as ok', [s, u, c])
    .then((r) => r.rows[0]!.ok);
const read = (db: Awaited<ReturnType<typeof createTestDb>>, s: string) =>
  db
    .query<{ c: string | null }>(
      'select preferred_channel as c from public.sessions where id = $1',
      [s],
    )
    .then((r) => r.rows[0]!.c);

it('stores a valid channel, clears it with null, and the CHECK rejects anything else', async () => {
  const db = await createTestDb();
  try {
    const { userId, sessionId } = await setup(db);
    expect(await read(db, sessionId)).toBeNull();
    for (const channel of ['linkedin', 'whatsapp', 'email', 'call', 'text']) {
      expect(await set(db, sessionId, userId, channel)).toBe(true);
      expect(await read(db, sessionId)).toBe(channel);
    }
    expect(await set(db, sessionId, userId, null)).toBe(true);
    expect(await read(db, sessionId)).toBeNull();
    await expect(set(db, sessionId, userId, 'fax')).rejects.toThrow(
      /sessions_preferred_channel_check/,
    );
  } finally {
    await db.close();
  }
});

it("refuses another rep's session, an unknown session, and one pending removal", async () => {
  const db = await createTestDb();
  try {
    const { userId, sessionId, other } = await setup(db);
    expect(await set(db, sessionId, other, 'email')).toBe(false);
    expect(await set(db, crypto.randomUUID(), userId, 'email')).toBe(false);
    expect(await read(db, sessionId)).toBeNull();

    await db.query('update public.sessions set erasure_requested_at = now() where id = $1', [
      sessionId,
    ]);
    expect(await set(db, sessionId, userId, 'email')).toBe(false);
    expect(await read(db, sessionId)).toBeNull();
  } finally {
    await db.close();
  }
});

it('is callable only by the service role', () => {
  const sql = readFileSync(
    'supabase/migrations/20261210080000_session_preferred_channel.sql',
    'utf8',
  );
  expect(sql).toMatch(
    /revoke execute on function public\.set_preferred_channel\(uuid, uuid, text\)\s+from public, anon, authenticated/,
  );
  expect(sql).toMatch(
    /grant execute on function public\.set_preferred_channel\(uuid, uuid, text\) to service_role/,
  );
});

const met = (db: Awaited<ReturnType<typeof createTestDb>>, s: string, u: string) =>
  db
    .query<{ ok: boolean }>('select public.mark_met_in_person($1, $2) as ok', [s, u])
    .then((r) => r.rows[0]!.ok);
const state = (db: Awaited<ReturnType<typeof createTestDb>>, s: string) =>
  db
    .query<{ o: string | null; sent: string | null; events: number }>(
      `select followup_outcome as o, followup_sent_at as sent,
              (select count(*)::int from public.session_events e
                where e.session_id = s.id and e.type = 'followup_sent') as events
         from public.sessions s where id = $1`,
      [s],
    )
    .then((r) => r.rows[0]!);

it('met in person closes the follow-up without marking anything sent', async () => {
  const db = await createTestDb();
  try {
    const { userId, sessionId, other } = await setup(db);
    expect(await met(db, sessionId, other)).toBe(false);
    expect(await met(db, crypto.randomUUID(), userId)).toBe(false);
    expect(await met(db, sessionId, userId)).toBe(true);
    expect(await met(db, sessionId, userId)).toBe(true); // idempotent
    expect(await state(db, sessionId)).toEqual({ o: 'met_in_person', sent: null, events: 0 });
    // The follow-up is closed: marking it sent afterwards is refused, as for any outcome.
    await expect(
      db.query('select public.mark_followup_sent($1, $2)', [sessionId, userId]),
    ).rejects.toThrow(/followup_closed/);
    // The no-tap draft job skips it.
    await db.query(
      "update public.sessions set first_viewed_at = null, details_completed_at = now(), registered_at = now() - interval '2 days' where id = $1",
      [sessionId],
    );
    const queued = await db.query<{ n: number }>(
      'select public.queue_no_tap_followups(now()) as n',
    );
    expect(queued.rows[0]!.n).toBe(0);
  } finally {
    await db.close();
  }
});

it('met in person does not overwrite a sent follow-up and is refused while removal is pending', async () => {
  const db = await createTestDb();
  try {
    const { userId, sessionId } = await setup(db);
    await db.query('select public.mark_followup_sent($1, $2)', [sessionId, userId]);
    await expect(met(db, sessionId, userId)).rejects.toThrow(/followup_closed/);
    expect((await state(db, sessionId)).o).toBeNull();
  } finally {
    await db.close();
  }
  const db2 = await createTestDb();
  try {
    const { userId, sessionId } = await setup(db2);
    await db2.query('update public.sessions set erasure_requested_at = now() where id = $1', [
      sessionId,
    ]);
    expect(await met(db2, sessionId, userId)).toBe(false);
    await expect(
      db2.query("update public.sessions set followup_outcome = 'nope' where id = $1", [sessionId]),
    ).rejects.toThrow(/sessions_followup_outcome_check/);
  } finally {
    await db2.close();
  }
});
