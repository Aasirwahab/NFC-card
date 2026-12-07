import { describe, expect, it } from 'vitest';
import { privateNoteFrom } from '@/lib/enrich/brief';

describe('privateNoteFrom', () => {
  it('leaves the scanned job title out of the private note', () => {
    expect(privateNoteFrom('Arsenal fan\nJob title: Sales Director')).toBe('Arsenal fan');
    expect(privateNoteFrom('Job title: Founder')).toBeNull();
    expect(privateNoteFrom(null)).toBeNull();
  });
});
