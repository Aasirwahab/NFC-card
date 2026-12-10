import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, seedFixture, type TestDb } from './harness';

const prefsMigration = '20261210070000_followup_prefs.sql';
const linkedinMigration = '20261210071000_prospect_request_linkedin.sql';
const hash = 'a'.repeat(64);
const profile = 'https://www.linkedin.com/in/tom-hargreaves';

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await db.close();
});

async function lead() {
  const fixture = await seedFixture(db, { cards: 1 });
  const sessionId = crypto.randomUUID();
  await db.query(`select * from public.register_card($1, $2, $3, $4, 'Rep', null)`, [
    sessionId,
    fixture.codes[0],
    fixture.eventId,
    fixture.userId,
  ]);
  await db.query('update public.sessions set first_viewed_at = now() where id = $1', [sessionId]);
  return { ...fixture, sessionId };
}
const ask = (sessionId: string, channel: string, contact: string, requester = hash) =>
  db.query<{ id: string; channel: string; contact_value: string }>(
    `select * from public.replace_prospect_request($1, $2, $3, $4, null, '2026-12-10-v2', $5, null)`,
    [sessionId, channel === 'call' ? 'call' : 'details', channel, contact, requester],
  );
const setPrefs = (userId: string, prefs: unknown) =>
  db.query('update public.profiles set followup_prefs = $2::jsonb where id = $1', [
    userId,
    JSON.stringify(prefs),
  ]);

describe('profiles.followup_prefs shape', () => {
  it('is nullable and defaults to null for existing reps', async () => {
    const { userId } = await seedFixture(db);
    expect(
      (await db.query('select followup_prefs from public.profiles where id = $1', [userId])).rows,
    ).toEqual([{ followup_prefs: null }]);
  });

  it('accepts a version 1 object with up to 3 distinct known channels', async () => {
    const { userId } = await seedFixture(db);
    for (const prefs of [
      { v: 1, channels: [], phone_off: true },
      { v: 1, channels: ['linkedin', 'whatsapp', 'email'], phone_off: true },
      { v: 1, channels: ['call', 'text'], phone_off: false },
    ])
      await setPrefs(userId, prefs);
    await db.query('update public.profiles set followup_prefs = null where id = $1', [userId]);
  });

  it.each([
    [
      'too many channels',
      { v: 1, channels: ['linkedin', 'whatsapp', 'email', 'text'], phone_off: true },
    ],
    ['a repeated channel', { v: 1, channels: ['email', 'email'], phone_off: true }],
    ['an unknown channel', { v: 1, channels: ['fax'], phone_off: true }],
    ['a non-string channel', { v: 1, channels: [1], phone_off: true }],
    ['channels not an array', { v: 1, channels: 'email', phone_off: true }],
    ['a wrong version', { v: 2, channels: ['email'], phone_off: true }],
    ['no version', { channels: ['email'], phone_off: true }],
    ['phone_off not a boolean', { v: 1, channels: ['email'], phone_off: 'yes' }],
    ['a missing phone_off', { v: 1, channels: ['email'] }],
    ['an extra key', { v: 1, channels: ['email'], phone_off: true, note: 'x' }],
    ['an array', []],
    ['a string', 'email'],
  ])('rejects %s', async (_name, prefs) => {
    const { userId } = await seedFixture(db);
    await expect(setPrefs(userId, prefs)).rejects.toThrow(/profiles_followup_prefs_check/);
  });
});

describe('LinkedIn prospect requests', () => {
  it('accepts a canonical /in/ profile link and rejects any other LinkedIn-channel contact', async () => {
    const { sessionId } = await lead();
    expect((await ask(sessionId, 'linkedin', profile)).rows[0]).toMatchObject({
      channel: 'linkedin',
      contact_value: profile,
    });
    for (const bad of [
      'https://www.linkedin.com/company/acme',
      'https://www.linkedin.com/redir/redirect?url=https://evil.example',
      'https://uk.linkedin.com/in/tom',
      'http://www.linkedin.com/in/tom',
      'https://www.linkedin.com/in/tom/details',
      'https://www.linkedin.com/in/',
      'linkedin.com/in/tom',
      'a@example.com',
      '+447700900123',
    ])
      await expect(ask(sessionId, 'linkedin', bad), bad).rejects.toThrow(
        /prospect_requests_contact_format/,
      );
  });

  it('does not let a LinkedIn link stand in for another channel', async () => {
    const { sessionId } = await lead();
    for (const channel of ['email', 'text', 'whatsapp', 'call'])
      await expect(ask(sessionId, channel, profile), channel).rejects.toThrow(
        /prospect_requests_contact_format/,
      );
  });

  it('still accepts the earlier channels', async () => {
    const { sessionId } = await lead();
    await ask(sessionId, 'email', 'a@example.com');
    await ask(sessionId, 'text', '+447700900123');
    await ask(sessionId, 'whatsapp', '+14155550123');
    await ask(sessionId, 'call', '+442079460958');
    expect(
      (
        await db.query<{ n: number }>(
          "select count(*)::int as n from public.prospect_requests where session_id = $1 and status = 'open'",
          [sessionId],
        )
      ).rows,
    ).toEqual([{ n: 1 }]);
  });

  it('refuses an erased, closed or unready lead exactly as before', async () => {
    const erased = await lead();
    await db.query('update public.sessions set erasure_requested_at = now() where id = $1', [
      erased.sessionId,
    ]);
    await expect(ask(erased.sessionId, 'linkedin', profile)).rejects.toThrow(/request_not_ready/);

    const closed = await lead();
    await db.query("update public.sessions set followup_outcome = 'replied' where id = $1", [
      closed.sessionId,
    ]);
    await expect(ask(closed.sessionId, 'linkedin', profile)).rejects.toThrow(/request_closed/);

    const given = await lead();
    await ask(given.sessionId, 'linkedin', profile);
    await expect(ask(given.sessionId, 'email', 'a@example.com', 'b'.repeat(64))).rejects.toThrow(
      /request_given/,
    );
    expect(
      (
        await db.query<{ n: number }>(
          'select count(*)::int as n from public.prospect_requests where session_id = $1',
          [erased.sessionId],
        )
      ).rows,
    ).toEqual([{ n: 0 }]);
  });

  it('withdraws a LinkedIn request with the requester proof, and refuses after erasure', async () => {
    const { sessionId } = await lead();
    const saved = (await ask(sessionId, 'linkedin', profile)).rows[0]!;
    const withdraw = (requester: string) =>
      db.query<{ id: string; status: string }>(
        'select * from public.withdraw_prospect_request($1, $2, $3, $4)',
        [sessionId, saved.id, requester, 'z'.repeat(64)],
      );
    expect((await withdraw('b'.repeat(64))).rows[0]?.id ?? null).toBeNull();
    expect((await withdraw(hash)).rows[0]).toMatchObject({ id: saved.id, status: 'withdrawn' });
    expect((await withdraw(hash)).rows[0]).toMatchObject({ status: 'withdrawn' });

    const erased = await lead();
    const open = (await ask(erased.sessionId, 'linkedin', profile)).rows[0]!;
    await db.query('update public.sessions set erasure_requested_at = now() where id = $1', [
      erased.sessionId,
    ]);
    const after = await db.query<{ id: string }>(
      'select * from public.withdraw_prospect_request($1, $2, $3, $4)',
      [erased.sessionId, open.id, hash, 'z'.repeat(64)],
    );
    expect(after.rows[0]?.id ?? null).toBeNull();
  });
});

describe('the published rollbacks', () => {
  const rollback = (file: string) =>
    readFileSync(`supabase/migrations/${file}`, 'utf8')
      .split('-- BEGIN ROLLBACK\n')[1]!
      .split('-- END ROLLBACK')[0]!
      .replace(/^-- ?/gm, '');

  it('removes the prefs column and its check', async () => {
    const own = await createTestDb();
    try {
      await own.exec(rollback(prefsMigration));
      expect(
        (
          await own.query(
            `select 1 from information_schema.columns
              where table_name = 'profiles' and column_name = 'followup_prefs'`,
          )
        ).rows,
      ).toEqual([]);
      expect(
        (await own.query("select to_regprocedure('public.followup_prefs_valid(jsonb)') as f")).rows,
      ).toEqual([{ f: null }]);
    } finally {
      await own.close();
    }
  });

  it('returns requests to the four earlier channels', async () => {
    const own = await createTestDb();
    try {
      await own.exec(rollback(linkedinMigration));
      await expect(
        own.query(
          `insert into public.prospect_requests(session_id, kind, channel, contact_value, consent_version, requester_token_hash)
           values (gen_random_uuid(), 'details', 'linkedin', $1, 'v', $2)`,
          [profile, hash],
        ),
      ).rejects.toThrow(/prospect_requests_channel_check/);
    } finally {
      await own.close();
    }
  });
});
