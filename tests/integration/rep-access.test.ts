import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness';

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});

const migration = readFileSync(
  join(process.cwd(), 'supabase/migrations/20261204100000_rep_access_approval.sql'),
  'utf8',
);
/** The backfill statement alone, so it can be re-run against users created after boot. */
const backfill = migration.slice(
  migration.indexOf('insert into public.early_access_requests'),
  migration.indexOf('on conflict (email) do update'),
);
const backfillFull = migration.slice(
  migration.indexOf('insert into public.early_access_requests'),
  migration.indexOf(';', migration.indexOf('on conflict (email) do update')) + 1,
);

const row = async (email: string) =>
  (
    await db.query<{ approved_at: string | null; approved_by: string | null; name: string }>(
      `select approved_at, approved_by, name from public.early_access_requests where email = $1`,
      [email],
    )
  ).rows[0];

describe('rep access approval migration', () => {
  it('backfill approves every existing user, lower-cased, and keeps the profile name', async () => {
    expect(backfill).toContain('auth.users');
    const a = (
      await db.query<{ id: string }>(
        `insert into auth.users(email) values ('Existing.Rep@Example.com') returning id`,
      )
    ).rows[0]!.id;
    await db.query(`insert into public.profiles(id, full_name) values ($1, 'Ex Rep')`, [a]);
    await db.query(`insert into auth.users(email) values ('noprofile@example.com')`);

    await db.exec(backfillFull);

    const r = await row('existing.rep@example.com');
    expect(r?.approved_by).toBe('backfill');
    expect(r?.approved_at).not.toBeNull();
    expect(r?.name).toBe('Ex Rep');
    expect((await row('noprofile@example.com'))?.name).toBe('noprofile');
  });

  it('backfill approves a user who had a pending request, keeping the request row', async () => {
    await db.query(`insert into auth.users(email) values ('was.pending@example.com')`);
    await db.query(
      `insert into public.early_access_requests(name, email) values ('Pending Person', 'was.pending@example.com')`,
    );
    await db.exec(backfillFull);
    const r = await row('was.pending@example.com');
    expect(r?.approved_at).not.toBeNull();
    expect(r?.name).toBe('Pending Person');
  });

  it('a new request starts unapproved, and re-requesting does not change approval', async () => {
    await db.query(
      `insert into public.early_access_requests(name, email) values ('New', 'new.person@example.com')`,
    );
    expect((await row('new.person@example.com'))?.approved_at).toBeNull();

    await db.query(
      `update public.early_access_requests set approved_at = now(), approved_by = 'staff@x.com' where email = 'new.person@example.com'`,
    );
    // The pilot route upserts name/email/role/ref only.
    await db.query(
      `insert into public.early_access_requests(name, email, role) values ('New again', 'new.person@example.com', 'r')
         on conflict (email) do update set name = excluded.name, role = excluded.role`,
    );
    expect((await row('new.person@example.com'))?.approved_at).not.toBeNull();
  });

  it('stays unreadable to anon and authenticated', async () => {
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      await expect(
        db.query(`select approved_at from public.early_access_requests`),
      ).rejects.toThrow(/permission denied/);
      await db.exec(`reset role`);
    }
  });

  it('caps approved_by length', async () => {
    await expect(
      db.query(
        `insert into public.early_access_requests(name, email, approved_by) values ('X','cap@example.com',$1)`,
        ['x'.repeat(300)],
      ),
    ).rejects.toThrow();
  });
});
