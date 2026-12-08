import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createTestDb, seedFixture } from './harness';

it('backfills old worker events by their occurrence, including an open request created before its consent timestamp', async () => {
  const db = await createTestDb('20261208140000');
  try {
    const { userId, eventId, codes } = await seedFixture(db, { cards: 3 });
    const alertTimes = ['2026-12-02T10:00:00Z', '2026-12-02T09:00:00Z', '2026-12-01T10:00:00Z'];
    const ids = [];
    for (const [index, occurredAt] of alertTimes.entries()) {
      const sessionId = crypto.randomUUID();
      const requestId = crypto.randomUUID();
      ids.push(requestId);
      await db.query("select public.register_card($1, $2, $3, $4, 'Rep', null)", [
        sessionId,
        codes[index],
        eventId,
        userId,
      ]);
      await db.query(
        `insert into public.prospect_requests
          (id, session_id, kind, channel, contact_value, consent_version, requester_token_hash, created_at, consent_at)
         values ($1, $2, 'call', 'call', '+447700900123', 'v1', repeat('a',64), '2026-12-02 08:00Z', '2026-12-02 09:30Z')`,
        [requestId, sessionId],
      );
      await db.query(
        `insert into public.session_events(session_id, type, occurred_at, meta)
         values ($1, 'request_alert_sent', $2, '{"channel":"call"}')`,
        [sessionId, occurredAt],
      );
    }
    await db.exec(
      readFileSync('supabase/migrations/20261208140000_prospect_request_alert_sent.sql', 'utf8'),
    );
    const { rows } = await db.query<{ id: string; alert_sent_at: Date | null }>(
      'select id, alert_sent_at from public.prospect_requests',
    );
    const stamps = new Map(rows.map((row) => [row.id, row.alert_sent_at?.toISOString() ?? null]));
    expect(ids.map((id) => stamps.get(id))).toEqual([
      '2026-12-02T10:00:00.000Z',
      '2026-12-02T09:00:00.000Z',
      null,
    ]);
  } finally {
    await db.close();
  }
});
