import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ configured: false }));
vi.mock('@/lib/email/mailer', () => ({ emailConfigured: () => state.configured }));

import { EmailAlertsNotice } from '@/components/email-alerts-notice';

describe('EmailAlertsNotice (T-021)', () => {
  beforeEach(() => {
    state.configured = false;
  });

  it('tells the rep alerts are off when email is not configured', () => {
    expect(renderToStaticMarkup(createElement(EmailAlertsNotice))).toContain(
      'Email alerts are off, so new leads show here on Today. Check back after each conversation.',
    );
  });

  it('says nothing when email works', () => {
    state.configured = true;
    expect(renderToStaticMarkup(createElement(EmailAlertsNotice))).toBe('');
  });
});
