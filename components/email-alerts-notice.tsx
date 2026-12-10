import Link from 'next/link';
import { emailConfigured } from '@/lib/email/mailer';

/** Shown while no email is configured: alerts never arrive, so Today is the only place leads appear. */
export function EmailAlertsNotice() {
  if (emailConfigured()) return null;
  return (
    <p className="text-ink-2 mt-3 text-sm" role="status">
      <Link href="/settings" className="underline underline-offset-2">
        Email alerts are off. Turn them on in Setup.
      </Link>
    </p>
  );
}
