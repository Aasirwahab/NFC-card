import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, seedFixture, type TestDb } from './harness';

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await db.close();
});

async function card() {
  const { userId, codes } = await seedFixture(db, { cards: 1 });
  const { rows } = await db.query<{ id: string }>(`select id from public.cards where code = $1`, [
    codes[0],
  ]);
  return { userId, cardId: rows[0]!.id };
}

const lead = (userId: string, cardId: string, over: Record<string, unknown> = {}) =>
  db.query(
    `insert into public.card_leads(user_id, card_id, name, email, phone, card_unverified, consent_version)
     values ($1, $2, $3, $4, $5, $6, 'v1') returning id`,
    [
      userId,
      cardId,
      over.name ?? 'Tom Hargreaves',
      over.email ?? 'tom@example.com',
      over.phone ?? null,
      over.unverified ?? true,
    ],
  );

describe('card_leads (T-030)', () => {
  it('stores a lead for the owner without touching sessions or the card', async () => {
    const { userId, cardId } = await card();
    await lead(userId, cardId);
    const { rows } = await db.query<{ n: number }>(
      `select count(*)::int as n from public.sessions`,
    );
    expect(rows[0]!.n).toBe(0);
    const cardRow = await db.query<{ status: string; verified_at: string | null }>(
      `select status, verified_at from public.cards where id = $1`,
      [cardId],
    );
    expect(cardRow.rows[0]).toEqual({ status: 'available', verified_at: null });
  });

  it('keeps one lead per card and email, and refuses malformed values', async () => {
    const { userId, cardId } = await card();
    await lead(userId, cardId);
    await expect(lead(userId, cardId)).rejects.toThrow(/card_leads_one_per_email/);
    await expect(lead(userId, cardId, { email: 'Tom@Example.com' })).rejects.toThrow();
    await expect(lead(userId, cardId, { email: 'nope' })).rejects.toThrow();
    await expect(lead(userId, cardId, { name: '  ', email: 'a@b.co' })).rejects.toThrow();
    await expect(lead(userId, cardId, { phone: '12345', email: 'c@d.co' })).rejects.toThrow();
    await lead(userId, cardId, { phone: '+447700900123', email: 'e@f.co' });
  });

  it('is closed to every API role (service role only)', async () => {
    const { userId, cardId } = await card();
    await lead(userId, cardId);
    const attempts = [
      () => db.query('select * from public.card_leads'),
      () => lead(userId, cardId, { email: 'z@z.co' }),
    ];
    for (const role of ['anon', 'authenticated']) {
      for (const attempt of attempts) {
        await db.exec('begin');
        try {
          await db.exec(`set local role ${role}`);
          await expect(attempt()).rejects.toThrow(/permission denied/);
        } finally {
          await db.exec('rollback');
        }
      }
    }
  });

  it('goes with the card when the card is deleted', async () => {
    const { userId, cardId } = await card();
    await lead(userId, cardId);
    await db.query(`delete from public.cards where id = $1`, [cardId]);
    const { rows } = await db.query<{ n: number }>(
      `select count(*)::int as n from public.card_leads where card_id = $1`,
      [cardId],
    );
    expect(rows[0]!.n).toBe(0);
  });

  it('is purged with the sessions’ twelve-month retention, keeping recent leads', async () => {
    const { userId, cardId } = await card();
    await lead(userId, cardId, { email: 'old@example.com' });
    await lead(userId, cardId, { email: 'new@example.com' });
    await db.query(
      `update public.card_leads set created_at = '2025-01-01', consent_at = '2025-01-01'
        where email = 'old@example.com'`,
    );
    await db.query(`update public.card_leads set created_at = '2026-09-01', consent_at = '2026-09-01'
        where email = 'new@example.com'`);
    await db.query(`select public.purge_expired_sessions(12, $1)`, ['2026-12-04T00:00:00Z']);
    const { rows } = await db.query<{ email: string }>(
      `select email from public.card_leads where card_id = $1`,
      [cardId],
    );
    expect(rows.map((r) => r.email)).toEqual(['new@example.com']);
  });
});
