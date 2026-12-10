import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { ReachBy } from '@/app/(app)/sessions/[id]/edit/reach-by';
import { DEFAULT_FOLLOWUP_PREFS } from '@/lib/domain/followup-prefs';
import { reachOptions } from '@/lib/domain/reach-by';
import type { RequestChannel } from '@/lib/domain/prospect-requests-view';
import type { ReachTarget } from '@/lib/rep/reach';

const targets: Record<RequestChannel, ReachTarget> = {
  linkedin: { href: 'https://www.linkedin.com/in/mei', text: 'Hi Mei' },
  whatsapp: { href: 'https://wa.me/447700900123?text=Hi', text: 'Hi' },
  email: { href: 'mailto:mei@example.com', text: 'Hi' },
  call: { href: null, text: null },
  text: { href: null, text: null },
};
const ask: { id: string; channel: RequestChannel; contact: string } = {
  id: 'r1',
  channel: 'whatsapp',
  contact: '+447700900123',
};

function dock(props: {
  initial?: RequestChannel | null;
  request?: typeof ask | null;
  metInPerson?: boolean;
}) {
  const request = props.request ?? null;
  return renderToStaticMarkup(
    <ReachBy
      sessionId="s1"
      first="Mei"
      initial={props.initial ?? 'linkedin'}
      request={request}
      options={reachOptions(DEFAULT_FOLLOWUP_PREFS, request?.channel ?? null, 'Mei')}
      targets={targets}
      shareText="Hi"
      metInPerson={props.metInPerson ?? false}
    />,
  );
}

it('met in person with nothing asked shows nothing to send', () => {
  const html = dock({ metInPerson: true });
  expect(html).toContain('Met in person. Nothing to send.');
  expect(html).not.toContain('Copy draft');
});

it('met in person does not hide an open ask: the action for the asked channel stays', () => {
  const html = dock({ metInPerson: true, request: ask, initial: 'whatsapp' });
  expect(html).not.toContain('Nothing to send.</p>');
  // An open ask renders a button (rechecked on tap), not a bare link to a cached destination.
  expect(html).toMatch(/<button[^>]*>Open WhatsApp<\/button>/);
  expect(html).not.toContain('href="https://wa.me');
});

it('without an ask the action is a plain link, with no recheck to make', () => {
  expect(dock({ initial: 'whatsapp' })).toContain('href="https://wa.me');
});

it('shows the channel the server now says, not the one it first rendered with', () => {
  expect(dock({ initial: 'linkedin' })).toContain('Reach by: LinkedIn');
  expect(dock({ initial: 'email', request: { ...ask, id: 'r2', channel: 'email' } })).toContain(
    'Reach by: Email',
  );
});
