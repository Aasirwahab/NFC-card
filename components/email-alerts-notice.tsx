import { emailConfigured } from '@/lib/email/mailer';

/** Shown while no email is configured: alerts never arrive, so Today is the only place leads appear. */
export function EmailAlertsNotice() {
  if (emailConfigured()) return null;
  return (
    <p className="text-ink-2 mt-3 text-sm" role="status">
      Email alerts are off, so new leads show here on Today. Check back after each conversation.
    </p>
  );
}
