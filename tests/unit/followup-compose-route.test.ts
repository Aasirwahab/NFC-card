import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  env: { NEXT_PUBLIC_APP_URL: 'https://app.example', FOLLOWUP_COMPOSER_ENABLED: false },
  session: vi.fn(),
  readVersion: vi.fn(),
  saveVersion: vi.fn(),
  recordEvent: vi.fn(),
  setReminder: vi.fn(),
  generateText: vi.fn(),
}));
vi.mock('@/lib/env', () => ({ env: m.env }));
vi.mock('@/lib/db/server', () => ({
  getRep: async () => ({ userId: 'u', confirmedEmail: 'a@b.test' }),
}));
vi.mock('@/lib/auth/approval', () => ({ repMayUseApp: async () => true }));
vi.mock('@/lib/db/service', () => ({ serviceClient: () => ({}) }));
vi.mock('@/lib/db/rep', () => ({
  getSessionForRep: m.session,
  getEvent: async () => ({ name: 'Plant Expo' }),
  getProfile: async () => ({ full_name: 'Zaid H' }),
  getBusinessProfile: async () => null,
}));
vi.mock('@/lib/followup/store', () => ({
  readVersion: m.readVersion,
  saveVersion: m.saveVersion,
  recordEvent: m.recordEvent,
  setReminder: m.setReminder,
  cancelReminder: vi.fn(),
}));
vi.mock('@/lib/security/budget', () => ({ spendDailyBudget: async () => null }));
vi.mock('@/lib/ai/models', () => ({ chatUsesMock: () => false, modelFor: () => ({ model: {} }) }));
vi.mock('ai', () => ({ generateText: m.generateText }));

import { POST } from '@/app/api/sessions/[id]/followup/compose/route';

const id = '11111111-1111-4111-8111-111111111111';
const version = '22222222-2222-4222-8222-222222222222';
const call = (body: unknown) =>
  POST(
    new Request('http://t/x', {
      method: 'POST',
      headers: { origin: 'https://app.example', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );

const lead = {
  id,
  status: 'active',
  event_id: 'e',
  prospect_name: 'Sam Lee',
  problems: ['Idle machines'],
  custom_problems: [],
  memorable_info: 'PRIVATE: his wife is unwell',
  research: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  m.env.FOLLOWUP_COMPOSER_ENABLED = true;
  m.session.mockResolvedValue(lead);
  m.saveVersion.mockResolvedValue(version);
  m.recordEvent.mockResolvedValue('ev');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('POST /api/sessions/[id]/followup/compose', () => {
  it('is 404 with the kill switch off, before any read or write', async () => {
    m.env.FOLLOWUP_COMPOSER_ENABLED = false;
    const response = await call({ action: 'ai', channel: 'email' });
    expect(response.status).toBe(404);
    expect(m.session).not.toHaveBeenCalled();
    expect(m.saveVersion).not.toHaveBeenCalled();
  });

  it('never sends the rep’s own words to a model', async () => {
    m.readVersion.mockResolvedValue({
      id: version,
      channel: 'email',
      origin: 'own',
      body: 'My own words',
      subject: null,
    });
    const response = await call({ action: 'refine', versionId: version, kind: 'shorter' });
    expect(response.status).toBe(422);
    expect(m.generateText).not.toHaveBeenCalled();
  });

  it('refines an AI version without the private note, and keeps the last version on failure', async () => {
    const draft =
      'Hi Sam,\n\nGood to meet you at Plant Expo. Would one day next week work?\n\nZaid';
    m.readVersion.mockResolvedValue({
      id: version,
      channel: 'email',
      origin: 'ai',
      body: draft,
      subject: 'Hi',
    });
    m.generateText.mockResolvedValueOnce({ text: 'Hi Sam, his wife is unwell, sorry. Zaid' });
    expect((await call({ action: 'refine', versionId: version, kind: 'friendlier' })).status).toBe(
      422,
    );
    expect(JSON.stringify(m.generateText.mock.calls)).not.toContain('PRIVATE');
    expect(m.saveVersion).not.toHaveBeenCalled();

    m.generateText.mockResolvedValueOnce({
      text: 'Hi Sam, great to meet you at Plant Expo. Would one day next week work? Zaid',
    });
    const ok = await call({ action: 'refine', versionId: version, kind: 'friendlier' });
    expect(ok.status).toBe(200);
    expect(m.saveVersion).toHaveBeenCalledWith(
      expect.objectContaining({ origin: 'ai', channel: 'email' }),
    );
  });

  it('refuses Mention when there is no approved point', async () => {
    m.readVersion.mockResolvedValue({
      id: version,
      channel: 'sms',
      origin: 'ai',
      body: 'Hi Sam',
      subject: null,
    });
    expect((await call({ action: 'refine', versionId: version, kind: 'mention' })).status).toBe(
      422,
    );
    expect(m.generateText).not.toHaveBeenCalled();
  });

  it('refuses own LinkedIn text over 200 characters', async () => {
    const response = await call({ action: 'own', channel: 'linkedin', body: 'x'.repeat(201) });
    expect(response.status).toBe(422);
    expect(m.saveVersion).not.toHaveBeenCalled();
  });

  it('needs a version for sent, and records replied without one', async () => {
    expect((await call({ action: 'event', kind: 'marked_sent' })).status).toBe(400);
    expect((await call({ action: 'event', kind: 'marked_replied' })).status).toBe(200);
    expect(m.recordEvent).toHaveBeenCalledWith(id, 'u', 'marked_replied', null);
  });

  it('validates the reminder time and zone, and reports a closed lead', async () => {
    const soon = new Date(Date.now() + 3_600_000).toISOString();
    expect(
      (await call({ action: 'remind', versionId: version, dueAt: soon, timezone: 'Mars/Base' }))
        .status,
    ).toBe(400);
    expect(
      (
        await call({
          action: 'remind',
          versionId: version,
          dueAt: '2020-01-01T00:00:00Z',
          timezone: 'Europe/London',
        })
      ).status,
    ).toBe(400);
    m.setReminder.mockResolvedValueOnce('closed');
    expect(
      (await call({ action: 'remind', versionId: version, dueAt: soon, timezone: 'Europe/London' }))
        .status,
    ).toBe(409);
  });

  it('is 404 for a lead that is not the rep’s', async () => {
    m.session.mockResolvedValue(null);
    expect((await call({ action: 'ai', channel: 'email' })).status).toBe(404);
  });
});
