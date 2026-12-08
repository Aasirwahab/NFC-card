import { describe, expect, it } from 'vitest';
import {
  activeBoardEvent,
  boardMatches,
  leadStatus,
  needsAttention,
  relativeTime,
  whatsappHref,
} from '@/lib/rep/board';

const lead = {
  viewed: false,
  booked: false,
  complete: true,
  enrichment: 'completed',
  held: false,
  edited: false,
  approved: false,
};

describe('Signal board', () => {
  it('uses the same active event window as card registration', () => {
    const today = { name: 'Today', event_date: '2026-12-08' };
    const tomorrow = { name: 'Tomorrow', event_date: '2026-12-09' };
    const yesterday = { name: 'Yesterday', event_date: '2026-12-07' };
    expect(activeBoardEvent([tomorrow, today, yesterday], '2026-12-08')).toBe(today);
    expect(activeBoardEvent([yesterday, tomorrow], '2026-12-08')).toBe(tomorrow);
    expect(activeBoardEvent([yesterday, tomorrow], '2026-12-12')).toBeUndefined();
  });
  it('ignores Unsorted and events without a date', () => {
    const unsorted = { name: 'Unsorted', event_date: '2026-12-08' };
    const undated = { name: 'Conference', event_date: null };
    expect(activeBoardEvent([unsorted, undated], '2026-12-08')).toBeUndefined();
  });

  it.each([
    ['2026-12-08T12:01:00Z', 'just now'],
    ['2026-12-08T12:00:00Z', 'just now'],
    ['2026-12-08T11:59:00Z', '1 min ago'],
    ['2026-12-08T11:00:00Z', '1 h ago'],
    ['2026-12-07T12:00:00Z', '1 d ago'],
    ['invalid-date', 'Unknown time'],
  ])('formats relative time for %s', (iso, expected) => {
    expect(relativeTime(iso, new Date('2026-12-08T12:00:00Z'))).toBe(expected);
  });

  it('keeps viewed leads in Follow up until a booking is recorded', () => {
    const warm = { ...lead, viewed: true };
    const booked = { ...warm, booked: true };
    expect(boardMatches('follow-up', lead)).toBe(false);
    expect(boardMatches('follow-up', warm)).toBe(true);
    expect(boardMatches('follow-up', booked)).toBe(false);
    expect(boardMatches('viewed', booked)).toBe(true);
    expect(boardMatches('booked', { ...booked, viewed: false })).toBe(true);
    expect(boardMatches('all', lead)).toBe(true);
  });

  it('separates missing details, held notes and live fallback notes', () => {
    expect(leadStatus({ ...lead, complete: false, viewed: true })).toBe('Needs details');
    expect(leadStatus({ ...lead, booked: true, viewed: true })).toBe('Booked');
    expect(leadStatus({ ...lead, held: true, viewed: true })).toBe('Review note');
    expect(leadStatus({ ...lead, enrichment: 'failed', viewed: true })).toBe('Safe note');
    expect(leadStatus({ ...lead, enrichment: 'processing' })).toBe('Writing note');
    expect(leadStatus({ ...lead, viewed: true })).toBe('Viewed');
    expect(needsAttention({ ...lead, enrichment: 'failed', edited: true })).toBe(false);
    expect(needsAttention({ ...lead, enrichment: 'queued', held: true })).toBe(false);
    expect(needsAttention({ ...lead, enrichment: 'failed' })).toBe(true);
    expect(boardMatches('to-fix', { ...lead, complete: false })).toBe(true);
  });

  it('clears an explicitly kept safe note from To check', () => {
    const kept = { ...lead, enrichment: 'failed', approved: true };
    expect(boardMatches('to-fix', kept)).toBe(false);
    expect(leadStatus(kept)).toBe('Safe note');
    expect(boardMatches('to-fix', { ...kept, complete: false })).toBe(true);
  });

  it.each([
    ['https://example.com/?text=hello', null],
    ['+1 415 555 0132?text=hello', 'https://wa.me/14155550132'],
    ['+44 (7700) 900-456', 'https://wa.me/447700900456'],
    ['+1 415 555 0132', 'https://wa.me/14155550132'],
    ['   ', null],
    [null, null],
  ])('uses only digits in WhatsApp links for %s', (phone, href) => {
    expect(whatsappHref(phone)).toBe(href);
  });
});
