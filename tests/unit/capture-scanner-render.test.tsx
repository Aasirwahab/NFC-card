import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DetailsForm } from '@/app/(app)/sessions/[id]/edit/details-form';
import type { Row } from '@/lib/db/types';

vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));

const session = { id: 'capture-test', event_sequence_number: 1 } as Row<'sessions'>;

describe('capture scanner', () => {
  it.each([
    [false, 'Scan LinkedIn or contact QR'],
    [true, 'Scan card, badge or LinkedIn QR'],
  ])('offers the scan types available when card reading is %s', (scanEnabled, label) => {
    const html = renderToStaticMarkup(
      <DetailsForm
        session={session}
        niches={[]}
        fallbackProblems={[]}
        eventName={null}
        cardCode=""
        events={[]}
        lookupEnabled={false}
        scanEnabled={scanEnabled}
        aiEnabled={false}
        justRegistered={false}
      />,
    );
    expect(html).toContain(label);
    expect(html).toContain('capture="environment"');
  });
});
