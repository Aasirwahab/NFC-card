import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { BookMeetingAction } from '@/app/c/[code]/booking';
import { ProspectRequest } from '@/app/c/[code]/prospect-request';
import styles from '@/app/ui-slice.module.css';

const useState = vi.hoisted(() => vi.fn());
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>();
  useState.mockImplementation(react.useState);
  return { ...react, useState };
});

function bar() {
  return renderToStaticMarkup(
    <ProspectRequest code="ABCDEFGH" first="Sam" footer={<footer>Privacy</footer>}>
      <BookMeetingAction
        code="ABCDEFGH"
        link={{ kind: 'cal', calOrigin: 'https://cal.com', calLink: 'sam/15min' }}
      />
    </ProspectRequest>,
  );
}

it('puts the request dialog after the sticky control as a sibling of the bar', () => {
  const markup = bar();
  expect(markup).toContain(styles.stickyActionControl);
  expect(markup).toMatch(
    /Book a meeting.*Ask Sam to message you<\/button><\/div><\/div><\/div><dialog/,
  );
  expect(markup).toContain('id="request-contact"');
});

it('replaces the request action with the persisted channel and withdrawal control', () => {
  // Seed only ProspectRequest's first state hook. The form and StickyAction use real state.
  useState.mockReturnValueOnce([
    { id: 'r1', kind: 'details', channel: 'whatsapp', status: 'open' },
    vi.fn(),
  ]);
  const markup = bar();
  expect(markup).toMatch(
    /Book a meeting.*Request sent · WhatsApp.*<button[^>]*>Withdraw<\/button>/,
  );
  expect(markup).not.toContain('Ask Sam to message you');
  expect(markup).toMatch(/<dialog.*Request sent to Sam.*>Done<.*>Withdraw my request</);
});

it.each([
  ['withdrawn', 'Your request was withdrawn.'],
  ['done', 'Sam marked your request complete.'],
])('keeps %s status in page flow ahead of the sticky control', (status, message) => {
  useState.mockReturnValueOnce([{ id: 'r1', status }, vi.fn()]);
  const markup = bar();
  expect(markup).toContain(message);
  expect(markup.indexOf(message)).toBeLessThan(markup.indexOf('<footer>'));
  expect(markup.indexOf('<footer>')).toBeLessThan(markup.indexOf(styles.stickyActionControl!));
  expect(markup).toContain('Ask Sam to message you');
});
