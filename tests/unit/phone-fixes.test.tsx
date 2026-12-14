import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { RemoveAboutThem, REMOVED_NOTE } from '@/app/(app)/sessions/[id]/edit/remove-about-them';

it('keeps the capture inputs at a 44px tap target', () => {
  const css = readFileSync('app/(app)/signal.module.css', 'utf8');
  expect(css).toMatch(/\.shell \.captureFields input\[id\] \{[^}]*min-height: 44px;/);
});

it('offers the remove button first and has a confirmation note to show after', () => {
  expect(renderToStaticMarkup(<RemoveAboutThem sessionId="s1" />)).toContain('Not them? Remove');
  expect(REMOVED_NOTE).toBe('Removed. Their page will be rewritten without it.');
});
