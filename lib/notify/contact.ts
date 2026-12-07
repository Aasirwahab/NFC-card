import { contactAlertEmail, type ContactAlertInput } from '@/lib/email/contact-alert';
import type { Mailer } from '@/lib/email/mailer';
import { PermanentJobError, type JobHandler } from '@/lib/jobs/types';

export type ContactAlertData = Omit<ContactAlertInput, 'sessionUrl'> & {
  status: string;
  to: string | null;
  consentAt: string | null;
};

/** Contact-form alerts and explicit-request alerts each have their own cooldown. */
export type AlertKind = 'contact' | 'request';

export type NotifyContactDeps = {
  load(sessionId: string): Promise<ContactAlertData | null>;
  send: Mailer;
  appUrl: string;
  /** When this session's last contact alert was sent, or null if none was. */
  lastAlertAt(sessionId: string, kind: AlertKind): Promise<string | null>;
  recordAlert(sessionId: string, kind: AlertKind): Promise<void>;
  now?: () => number;
  log(event: string, details: Record<string, unknown>): void;
};

/** One alert per session per window: repeated saves must not spam the rep. */
export const CONTACT_ALERT_WINDOW_MS = 10 * 60_000;

export function createNotifyContactHandler(deps: NotifyContactDeps): JobHandler {
  return async (context) => {
    const sessionId = context.job.session_id;
    if (!sessionId) throw new PermanentJobError('notify_contact job has no session');

    // Several saves may share one live job, so read the latest contact at send time.
    const data = await deps.load(sessionId);
    if (!data || data.status !== 'active') {
      deps.log('contact_alert_skipped', { sessionId, reason: data ? data.status : 'missing' });
      return;
    }
    if (!data.to || !data.consentAt || (!data.email && !data.phone)) {
      deps.log('contact_alert_skipped', {
        sessionId,
        reason: !data.to ? 'no_rep_email' : 'no_contact',
      });
      return;
    }

    // An explicit request ("call me" / "send details") is not held back by an earlier
    // contact-form alert, but repeated request alerts still share a cooldown.
    const kind: AlertKind = data.request ? 'request' : 'contact';
    const lastAlert = await deps.lastAlertAt(sessionId, kind);
    const now = (deps.now ?? Date.now)();
    if (lastAlert && now - new Date(lastAlert).getTime() < CONTACT_ALERT_WINDOW_MS) {
      deps.log('contact_alert_skipped', { sessionId, reason: 'recent_alert' });
      return;
    }

    const email = contactAlertEmail({
      ...data,
      sessionUrl: new URL(`/sessions/${sessionId}/edit`, deps.appUrl).toString(),
    });
    const result = await context.step('send', 15_000, () =>
      deps.send({
        to: data.to!,
        ...email,
        idempotencyKey: `notify_contact:${sessionId}:${data.consentAt}`,
      }),
    );
    if (result === 'skipped') return;
    await context.step('record', 5_000, async () => {
      await deps.recordAlert(sessionId, kind);
      return null;
    });
    deps.log('contact_alert', { sessionId, result });
  };
}
