import { after } from 'next/server';

/**
 * The alerts worth waking up for (spec §24.2), as one structured log line each.
 *
 * `level: "alert"` is the thing to filter on in a log drain. A few events are also
 * emailed to STAFF_EMAILS (see `lib/alert-notify.ts`); that is the only channel
 * beyond the log, and it needs no new dependency. Sentry is not wired
 * (SENTRY_DSN is optional in the env schema).
 */
export function alert(event: string, details: Record<string, unknown>): void {
  console.error(
    JSON.stringify({ level: 'alert', event, at: new Date().toISOString(), ...details }),
  );

  // Lazy: an alert must never throw, wait, or pull the env/mailer modules into a caller
  // that only wanted a log line. The send is registered with Next's after() so a serverless
  // function is kept alive until the email has gone; outside a request (a script, a test)
  // after() throws and the promise simply runs on its own.
  const send = import('./alert-notify').then((m) => m.notifyStaff(event, details)).catch(() => {});
  try {
    after(send);
  } catch {
    void send;
  }
}
