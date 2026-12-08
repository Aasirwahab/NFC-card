import { Children, isValidElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { Board } from '@/app/(app)/dashboard/board';
import { LeadList } from '@/app/(app)/dashboard/lead-list';

const useState = vi.hoisted(() => vi.fn());
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useState,
}));

it('keeps search visible without leads and resets search when the board key changes', () => {
  let search: string | undefined;
  let previousKey: React.Key | null = null;
  useState.mockImplementation((initial: string) => [
    (search ??= initial),
    (next: string) => {
      search = next;
    },
  ]);
  const leads = [{ id: 'maya', searchText: 'Maya Lane', card: <p>Maya Lane</p> }];

  function render(filter: string, rows: typeof leads) {
    const board = Board({
      sessions: [],
      events: [],
      filter,
      timezone: 'UTC',
      reviewBeforeLive: false,
      now: new Date('2026-12-08T12:00:00Z'),
    });
    const list = Children.toArray(board.props.children).find(
      (child) => isValidElement(child) && child.type === LeadList,
    );
    if (!isValidElement<ComponentProps<typeof LeadList>>(list)) throw new Error('Missing LeadList');
    // Apply React's keyed remount behavior to the mocked state slot.
    if (list.key !== previousKey) search = undefined;
    previousKey = list.key;
    const tree = LeadList({ ...list.props, leads: rows });
    const input = Children.toArray(tree.props.children).find(
      (child) => isValidElement(child) && child.type === 'input',
    );
    return { html: renderToStaticMarkup(tree), input };
  }

  const { input } = render('all', leads);
  if (!isValidElement<ComponentProps<'input'>>(input)) throw new Error('Missing search input');
  input.props.onChange?.({ target: { value: 'missing' } } as React.ChangeEvent<HTMLInputElement>);

  const empty = render('all', []).html;
  expect(empty).toMatch(/<input[^>]+type="search"[^>]+value="missing"/);
  expect(empty).toContain('No leads match your search.');

  const reset = render('to-fix', leads).html;
  expect(reset).toMatch(/<input[^>]+type="search"[^>]+value=""/);
  expect(reset).toContain('Maya Lane');
});
