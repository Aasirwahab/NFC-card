import { emailConfigured } from '@/lib/email/mailer';

/** Shown while no email is configured: alerts never arrive, so the Board is the only place leads appear. */
export function EmailAlertsNotice() {
  if (emailConfigured()) return null;
  return (
    <p className="text-ink-2 mt-3 text-sm" role="status">
      Email alerts are off. Check the Board for new leads after each conversation.
    </p>
  );
}
