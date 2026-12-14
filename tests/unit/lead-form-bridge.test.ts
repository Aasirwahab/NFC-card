import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import {
  announceConfirmedName,
  onConfirmedName,
  openNote,
} from '@/app/(app)/sessions/[id]/edit/lead-form-bridge';
import { CONVERSATION_REQUIRED, hasConversation } from '@/lib/domain/pitch';

const form = readFileSync('app/(app)/sessions/[id]/edit/details-form.tsx', 'utf8');

it('confirm -> save keeps the confirmed name: the form takes the server name', () => {
  const bus = new EventTarget();
  let name = 'Zaid Zameer'; // what the form holds before confirming
  const off = onConfirmedName((n) => (name = n), bus);
  announceConfirmedName('Zaidh Zameer', bus);
  expect(name).toBe('Zaidh Zameer'); // the next Save sends this, not the old spelling
  off();
  announceConfirmedName('Other', bus);
  expect(name).toBe('Zaidh Zameer');
});

it('the form listens for the confirmed name and the confirm button announces it', () => {
  expect(form).toContain('onConfirmedName(');
  expect(readFileSync('app/(app)/sessions/[id]/edit/confirm-about-them.tsx', 'utf8')).toContain(
    'announceConfirmedName(res.name)',
  );
});

it('a lead with only a private note has no conversation, and the Details tab says how to start', () => {
  expect(hasConversation({ problems: [], custom_problems: '' })).toBe(false);
  expect(form).toMatch(/\) : \(\s*<p[^>]*>\s*\{CONVERSATION_REQUIRED\}/);
  expect(CONVERSATION_REQUIRED).toBe(
    'Add what you talked about or choose a topic to write their pitch.',
  );
});

it('"Other" opens the Shown to them box: scrolls to it and focuses it', () => {
  const note = { scrollIntoView: vi.fn(), focus: vi.fn() };
  openNote(note);
  expect(note.scrollIntoView).toHaveBeenCalled();
  expect(note.focus).toHaveBeenCalled();
  expect(() => openNote(null)).not.toThrow();
  expect(form).toContain('onClick={() => openNote(publicNote.current)}');
});
