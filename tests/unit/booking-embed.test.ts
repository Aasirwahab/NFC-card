import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const calProps: Record<string, unknown>[] = [];
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock('@calcom/embed-react', () => ({
  getCalApi: async () => () => undefined,
  default: (props: Record<string, unknown>) => {
    calProps.push(props);
    return null;
  },
}));
let requests = 0;
vi.mock('@/app/c/[code]/cta-chain', () => ({ useCtaChain: () => ({ bookRequests: requests }) }));

import { Booking, BookMeetingAction } from '@/app/c/[code]/booking';
import { parseBookingUrl } from '@/lib/booking/link';

const link = parseBookingUrl('https://cal.com/demo-rep/15min')!;
const props = {
  sessionId: 's1',
  prospectName: 'Tom',
  link,
  preview: false,
  first: 'Sam',
  booked: false,
};

describe('booking with a valid Cal.com link', () => {
  it('keeps the booking button separate and loads no calendar until it is opened', () => {
    requests = 0;
    const markup = renderToStaticMarkup(createElement(Booking, props));
    expect(markup).toBe('');
    expect(renderToStaticMarkup(createElement(BookMeetingAction, { code: 'ABCDEFGH' }))).toContain(
      'Book a meeting',
    );
    expect(calProps).toHaveLength(0);
  });
  it('opens the embed on the rep’s path with the library default origin', () => {
    requests = 1;
    renderToStaticMarkup(createElement(Booking, props));
    expect(calProps[0]).toMatchObject({ calLink: 'demo-rep/15min' });
    expect(calProps[0]).not.toHaveProperty('calOrigin');
    expect(renderToStaticMarkup(createElement(BookMeetingAction, { code: 'ABCDEFGH' }))).toBe('');
  });
});
