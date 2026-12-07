import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', () => ({ env: { CHAT_ENABLED: true } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {}, push() {} }) }));
vi.mock('@/lib/email/mailer', () => ({ emailConfigured: () => false }));

import { ProspectView } from '@/app/c/[code]/prospect-view';
import { OwnerCard } from '@/app/c/[code]/owner-card';
import type { Resolved } from '@/lib/db/landing';

/**
 * What an iPhone is sent, state by state (T-030): the server-rendered markup. Client
 * behaviour (the dock, the form submit) is not run here; what is asserted is what a
 * prospect would see before any script does.
 */

type Prospect = Extract<Resolved, { audience: 'prospect' }>;
type Owner = Extract<Resolved, { audience: 'owner' }>;

const rep: Owner['rep'] = {
  fullName: 'Sam Carter',
  title: 'Sales Director',
  photoUrl: 'https://img.example/sam.jpg',
  bookingUrl: 'https://cal.com/sam/15min',
  linkedinUrl: 'https://www.linkedin.com/in/samcarter',
  reviewBeforeLive: false,
  contactForm: {
    enabled: true,
    title: 'Share your details with {first}',
    intro: 'So {first} can get back to you. Only {first} sees this.',
    button: 'Share with {first}',
    contactLabel: 'Email address or UK mobile',
    contactRequired: true as const,
    fields: {
      name: { ask: false, required: false },
      company: { ask: false, required: false },
      jobTitle: { ask: false, required: false },
      message: { ask: true, required: false },
    },
    questions: [],
  },
};
const business = {
  companyName: 'BuildRite',
  tagline: 'Site safety kit delivered next day',
  logoUrl: null,
  services: ['Scaffold inspections', 'Hi-vis workwear'],
  website: 'buildrite.co.uk',
};
const session = {
  id: '11111111-1111-4111-8111-111111111111',
  user_id: '22222222-2222-4222-8222-222222222222',
  event_id: null,
  details_completed_at: '2026-12-01T10:00:00Z',
  prospect_name: 'Tom Hargreaves',
  prospect_company: 'Hargreaves Build',
  problems: ['Late deliveries'],
  custom_problems: null,
  enrichment_status: 'completed',
  generated_pitch: 'Tom, good to meet you.\n\nHere is one idea.',
  rep_pitch: null,
  details_revision: 1,
  pitch_approved_revision: null,
  first_viewed_at: null,
  chat_response_count: 0,
};
const prospect = (over: Partial<Prospect> = {}, repOver: Partial<Owner['rep']> = {}): Prospect =>
  ({
    audience: 'prospect',
    code: 'ABCDEFGH',
    session,
    view: { state: 'completed', pitch: 'Tom, good to meet you.\n\nHere is one idea.' },
    held: false,
    rep: { ...rep, ...repOver },
    business,
    showcase: { items: [], quote: null },
    eventName: 'Build Expo',
    playbook: null,
    ...over,
  }) as Prospect;
const owner = (over: Partial<Owner> = {}, repOver: Partial<Owner['rep']> = {}): Owner => ({
  audience: 'owner',
  code: 'ABCDEFGH',
  ownerId: session.user_id,
  cardId: 'card-1',
  unverified: false,
  cardStatus: 'available',
  sessionId: null,
  rep: { ...rep, ...repOver },
  business,
  showcase: { items: [], quote: null },
  ...over,
});
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const at = (markup: string, text: string) => {
  const i = markup.indexOf(text);
  expect(i, `"${text}" should be on the page`).toBeGreaterThan(-1);
  return i;
};

describe('the full page', () => {
  const page = html(createElement(ProspectView, { resolved: prospect() }));

  it('opens with the rep, the event, the outcome line and the person’s name', () => {
    for (const t of ['Sam Carter', 'Sales Director · BuildRite', 'sam.jpg', 'Hi Tom'])
      expect(page).toContain(t);
    expect(page).toContain('Great meeting you at Build Expo');
    expect(page).toContain('Site safety kit delivered next day');
  });

  it('leads with one booking action named from the rep’s own link, ahead of everything else', () => {
    expect(page).toContain('Book a 15-min call');
    expect(page).not.toContain('Book a meeting with');
    expect(at(page, 'Book a 15-min call')).toBeLessThan(at(page, 'Save Sam’s contact'));
    expect(at(page, 'Save Sam’s contact')).toBeLessThan(at(page, 'Connect with Sam on LinkedIn'));
    expect(page.match(/Book a 15-min call/g)).toHaveLength(1);
  });

  it('keeps Save contact and LinkedIn as secondary links', () => {
    expect(page).toContain('href="/c/ABCDEFGH/contact"');
    expect(page).toContain('Connect with Sam on LinkedIn');
  });

  it('shows a trust strip made only of real facts, and the share-your-details section', () => {
    expect(page).toContain('Your details stay private to Sam');
    expect(page).toContain('href="/privacy"');
    expect(page).toContain('buildrite.co.uk');
    expect(page).toContain('Share your details');
    expect(page).toContain('Share your details with Sam');
    for (const invented of ['★', 'rated', 'trusted by', 'ISO ', 'Certified', 'reviews'])
      expect(page.toLowerCase()).not.toContain(invented.toLowerCase());
  });

  it('with no calendar, saving the contact is the one dominant action', () => {
    const noCal = html(
      createElement(ProspectView, { resolved: prospect({}, { bookingUrl: null }) }),
    );
    expect(noCal).toContain('Save Sam’s contact');
    expect(noCal).not.toContain('Book a');
    expect(noCal).toContain('Connect with Sam on LinkedIn');
    expect(at(noCal, 'Save Sam’s contact')).toBeLessThan(at(noCal, 'Connect with Sam on LinkedIn'));
  });

  it('says booking is not set up when the pitch promises it but there is no link', () => {
    const view = {
      state: 'completed',
      pitch: 'Tom, good to meet you.\n\nPick a time below.',
    } as never;
    const note = 'Booking isn’t set up yet. Save Sam’s contact or share your details below.';
    const noCal = html(
      createElement(ProspectView, { resolved: prospect({ view }, { bookingUrl: null }) }),
    );
    expect(noCal).toContain(note);
    expect(html(createElement(ProspectView, { resolved: prospect({ view }) }))).not.toContain(note);
    const plain = html(
      createElement(ProspectView, { resolved: prospect({}, { bookingUrl: null }) }),
    );
    expect(plain).not.toContain(note);
  });

  it('claims nothing about call length when the link does not say', () => {
    const generic = html(
      createElement(ProspectView, {
        resolved: prospect({}, { bookingUrl: 'https://cal.com/sam/intro' }),
      }),
    );
    expect(generic).toContain('Book a call with Sam');
    expect(generic).not.toMatch(/\d+-min/);
  });

  it('falls back to a plain note line, and no outcome line, when the rep has set neither', () => {
    const bare = html(
      createElement(ProspectView, {
        resolved: prospect({ eventName: null, business: { ...business, tagline: null } }),
      }),
    );
    expect(bare).toContain('A note from Sam');
    expect(bare).not.toContain('Great meeting you');
    expect(bare).not.toContain('Site safety kit');
  });
});

describe('the held page', () => {
  const page = html(
    createElement(ProspectView, {
      resolved: prospect({ held: true, view: { state: 'held' } as never }),
    }),
  );
  it('says it is being prepared, with the contact as the one action and no pitch, booking or form', () => {
    expect(page).toContain('Sam is preparing this page');
    expect(page).toContain('Save Sam’s contact');
    expect(page).toContain('Your details stay private to Sam');
    expect(page).not.toContain('Book a');
    expect(page).not.toContain('Share your details');
    expect(page).not.toContain('Here is one idea');
  });
});

describe('the portfolio', () => {
  const page = html(createElement(OwnerCard, { resolved: owner() }));
  it('shows the rep, a dominant booking link, the trust strip and the sharing form', () => {
    expect(page).toContain('Meet Sam');
    expect(page).toContain('Site safety kit delivered next day');
    expect(page).toContain('href="https://cal.com/sam/15min"');
    expect(page).toContain('Book a 15-min call');
    expect(page).toContain('Your details stay private to Sam');
    expect(page).toContain('Share your details');
  });
  it('asks for name and work email, with phone, company and a note optional and iOS-friendly', () => {
    const tag = (name: string) =>
      page.match(new RegExp(`<(?:input|textarea)[^>]*name="${name}"[^>]*>`))![0];
    expect(tag('name')).toContain('required');
    expect(tag('email')).toContain('required');
    expect(tag('email')).toContain('type="email"');
    expect(tag('email').toLowerCase()).toContain('autocomplete="email"');
    expect(tag('phone')).toContain('type="tel"');
    for (const optional of ['phone', 'company', 'note'])
      expect(tag(optional)).not.toContain('required');
    expect(page).toContain('Work email');
    // The label sits above each field.
    expect(at(page, '>Work email<')).toBeLessThan(at(page, 'name="email"'));
  });
  it('puts the consent line above Send, linked to it, with a hidden honeypot', () => {
    expect(at(page, 'UK GDPR')).toBeLessThan(at(page, 'type="submit"'));
    const id = page.match(/<p id="([^"]+-consent)"/)![1];
    expect(page).toContain(`aria-describedby="${id}"`);
    expect(page).toMatch(/aria-hidden="true"[^>]*><label[^>]*>Leave this empty/);
    expect(page).toContain('name="hp"');
  });
  it('has a plain UK GDPR consent line linking the privacy notice', () => {
    expect(page).toContain('UK GDPR');
    expect(page).toMatch(/<a href="\/privacy">privacy notice<\/a>/);
  });
  it('with no calendar, the contact is the dominant action', () => {
    const noCal = html(createElement(OwnerCard, { resolved: owner({}, { bookingUrl: null }) }));
    expect(noCal).toContain('Save Sam’s contact');
    expect(noCal).not.toContain('Book a');
  });
});

describe('a written-but-unverified card', () => {
  const page = html(createElement(OwnerCard, { resolved: owner({ unverified: true }) }));
  it('shows the same portfolio, offers the contact and the sharing form, and is not a dead end', () => {
    expect(page).toContain('Meet Sam');
    expect(page).toContain('href="/c/ABCDEFGH/contact"');
    expect(page).toContain('Share your details');
    expect(page).not.toContain('unavailable');
    expect(page).not.toContain('not been checked');
  });
  it('offers no chat and no tracked actions', () => {
    expect(page).not.toContain('role="dialog"');
    expect(page).not.toContain('/api/chat');
    expect(page).not.toContain('linkedin-opened');
  });
});
