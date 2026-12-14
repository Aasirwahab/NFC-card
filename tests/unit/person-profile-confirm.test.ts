import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/security/rate-limit', () => ({ checkDailyBudget: vi.fn() }));
vi.mock('@/lib/env', () => ({ env: {} }));

const URL_A = 'https://www.linkedin.com/in/zaidh-zameer';
const state = vi.hoisted(() => ({
  profile: null as Record<string, unknown> | null,
  session: null as Record<string, unknown> | null,
  update: vi.fn(),
}));

vi.mock('@/lib/db/service', () => ({
  serviceClient: () => ({
    from: (table: string) => {
      const query: Record<string, unknown> = {
        select: () => query,
        eq: () => query,
        is: () => query,
        maybeSingle: async () => ({
          error: null,
          data: table === 'lead_profile' ? state.profile : state.session,
        }),
        update: (values: unknown) => {
          state.update(values);
          return { eq: () => ({ eq: async () => ({ error: null }) }) };
        },
      };
      return query;
    },
  }),
}));

import { confirmLeadProfileName } from '@/lib/enrich/person/deps';

beforeEach(() => {
  state.update.mockReset();
  state.profile = { profile_name: 'Zaidh Zameer', status: 'done', url: URL_A };
  state.session = { prospect_name: 'Zaid Zameer', linkedin_url: URL_A };
});

describe('confirmLeadProfileName', () => {
  it('sets the lead name to the profile spelling for a close match', async () => {
    expect(await confirmLeadProfileName('u1', 's1')).toBe(true);
    expect(state.update).toHaveBeenCalledWith({ prospect_name: 'Zaidh Zameer' });
  });

  it.each([
    ['profile removed', () => (state.profile = null)],
    ['not another rep’s session', () => (state.session = null)],
    [
      'different person',
      () => (state.session = { prospect_name: 'Alex Other', linkedin_url: URL_A }),
    ],
    [
      'already exact',
      () => (state.session = { prospect_name: 'Zaidh Zameer', linkedin_url: URL_A }),
    ],
    ['link changed', () => (state.session = { prospect_name: 'Zaid Zameer', linkedin_url: null })],
  ])('changes nothing: %s', async (_label, arrange) => {
    arrange();
    expect(await confirmLeadProfileName('u1', 's1')).toBe(false);
    expect(state.update).not.toHaveBeenCalled();
  });
});
