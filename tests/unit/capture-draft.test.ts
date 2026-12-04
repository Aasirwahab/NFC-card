import { describe, expect, it } from 'vitest';
import { serializeCaptureDraft } from '@/lib/capture/draft';

describe('capture drafts', () => {
  const draft = {
    name: 'Sarah Whitlock',
    company: 'Whitlock Homes',
    website: '',
    email: '',
    phone: '',
    linkedin: '',
    niche: 'Property developers',
    problems: ['Deals stall waiting on funding'],
    customProblems: '',
  };

  it('keeps the form fields across JSON storage', () => {
    const before = Date.now();
    const stored = JSON.parse(serializeCaptureDraft(draft));

    expect(stored).toEqual({ ...draft, savedAt: expect.any(Number) });
    expect(stored.savedAt).toBeGreaterThanOrEqual(before);
    expect(stored.savedAt).toBeLessThanOrEqual(Date.now());
  });

  it('excludes private notes and any other fields from local storage', () => {
    const withPrivateNote = { ...draft, memorable: 'Private', memorable_info: 'Private' };
    const stored = JSON.parse(serializeCaptureDraft(withPrivateNote));

    expect(stored).not.toHaveProperty('memorable');
    expect(stored).not.toHaveProperty('memorable_info');
  });
});

import {
  chipProblemsAllAreas,
  chipProblemsForAll,
  joinNiches,
  parseNicheList,
} from '@/lib/capture/chips';

describe('several areas at once', () => {
  const niches = [
    { name: 'Clinics', problems: ['Missed calls', 'No-shows'] },
    { name: 'Trades', problems: ['Missed calls', 'Slow quotes'] },
  ];

  it('shows each problem once across every ticked area', () => {
    expect(chipProblemsForAll(niches, ['Clinics', 'Trades'], [])).toEqual([
      'Missed calls',
      'No-shows',
      'Slow quotes',
    ]);
  });

  it('round-trips the ticked areas through the single niche column', () => {
    const stored = joinNiches(['Clinics', 'Trades']);
    expect(parseNicheList(stored, niches)).toEqual(['Clinics', 'Trades']);
  });

  it('starts on the first area, and drops an area that no longer exists', () => {
    expect(parseNicheList(null, niches)).toEqual(['Clinics']);
    expect(parseNicheList('Gone | Trades', niches)).toEqual(['Trades']);
  });

  it('falls back to the playbook when nothing is ticked and the event has no problems', () => {
    expect(chipProblemsForAll([{ name: 'A', problems: [] }], [], ['Common one'])).toEqual([
      'Common one',
    ]);
  });
});

import { visibleChips } from '@/lib/capture/chips';

describe('long chip lists', () => {
  const all = Array.from({ length: 20 }, (_, i) => `p${i}`);

  it('shows eight, hides the rest, and says how many', () => {
    const v = visibleChips(all, [], false);
    expect(v.shown).toHaveLength(8);
    expect(v.hiddenCount).toBe(12);
  });

  it('keeps a ticked chip on screen even when it is deep in the list', () => {
    const v = visibleChips(all, ['p19'], false);
    expect(v.shown.slice(0, 8)).toEqual(all.slice(0, 8));
    expect(v.shown).toContain('p19');
    expect(v.hiddenCount).toBe(11);
  });

  it('shows everything when expanded', () => {
    expect(visibleChips(all, ['p3'], true)).toEqual({ shown: all, hiddenCount: 0 });
  });
});

describe('niche storage limit', () => {
  it('keeps whole area names only when the joined text would pass 80 characters', () => {
    const long = ['a'.repeat(40), 'b'.repeat(30), 'c'.repeat(20)];
    expect(joinNiches(long)).toBe(`${'a'.repeat(40)} | ${'b'.repeat(30)}`);
  });
});

describe('chipProblemsAllAreas', () => {
  const niches = [
    { name: 'Clinics', problems: ['No-shows', 'Old website'] },
    { name: 'Trades', problems: ['Slow quotes', 'Old website'] },
  ];
  it('lists every area, the ticked ones first, without repeats', () => {
    expect(chipProblemsAllAreas(niches, ['Trades'], [])).toEqual([
      'Slow quotes',
      'Old website',
      'No-shows',
    ]);
    expect(chipProblemsAllAreas(niches, [], [])).toEqual([
      'No-shows',
      'Old website',
      'Slow quotes',
    ]);
  });
  it('falls back to the playbook when the event has no problems', () => {
    expect(chipProblemsAllAreas([{ name: 'A', problems: [] }], [], ['Common'])).toEqual(['Common']);
  });
});

import {
  draftAction,
  draftExpired,
  draftValues,
  sameDraft,
  shouldRestoreDraft,
} from '@/lib/capture/draft';

describe('drafts follow unsaved changes', () => {
  const base = {
    name: 'Sarah',
    company: 'Whitlock',
    website: '',
    email: '',
    phone: '',
    linkedin: '',
    niche: 'Property',
    problems: ['A'],
    customProblems: '',
  };
  const now = Date.parse('2026-12-04T12:00:00Z');
  const stored = (over: Record<string, unknown>) => ({ savedAt: now - 1000, ...base, ...over });

  it('restores a draft that differs and is newer than the last save, saved lead or not', () => {
    expect(shouldRestoreDraft(stored({ phone: '07700 900123' }), base, null, now)).toBe(true);
    expect(shouldRestoreDraft(stored({ phone: '07700' }), base, '2026-12-04T11:00:00Z', now)).toBe(
      true,
    );
  });

  it('does not restore a draft equal to the form, older than the save, or older than 12 hours', () => {
    expect(shouldRestoreDraft(stored({}), base, null, now)).toBe(false);
    expect(shouldRestoreDraft(stored({ phone: '1' }), base, '2026-12-04T12:30:00Z', now)).toBe(
      false,
    );
    expect(
      shouldRestoreDraft(stored({ phone: '1', savedAt: now - 13 * 3600_000 }), base, null, now),
    ).toBe(false);
    expect(draftExpired({ savedAt: now - 13 * 3600_000 }, now)).toBe(true);
    expect(draftExpired({}, now)).toBe(true);
  });

  it("folds an older draft's separate quick note into the note", () => {
    expect(draftValues({ line: 'said hi' }, base).customProblems).toBe('said hi');
    expect(draftValues({ customProblems: 'a', line: 'b' }, base).customProblems).toBe('a\nb');
    expect(draftValues({ name: 5 }, base).name).toBe('Sarah');
  });

  it('compares drafts by value', () => {
    expect(sameDraft(base, { ...base, problems: ['A'] })).toBe(true);
    expect(sameDraft(base, { ...base, problems: ['B'] })).toBe(false);
    expect(sameDraft(base, { ...base, email: 'x' })).toBe(false);
  });

  it('writes after any unsaved change, clears when back to saved values, skips right after a save', () => {
    expect(draftAction({ saved: false, dirty: true })).toBe('write');
    expect(draftAction({ saved: false, dirty: false })).toBe('clear');
    expect(draftAction({ saved: true, dirty: false })).toBe('skip');
  });
});
