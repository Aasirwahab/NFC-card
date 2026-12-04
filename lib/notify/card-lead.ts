import { contactAlertEmail } from '@/lib/email/contact-alert';
import type { Mailer } from '@/lib/email/mailer';
import { PermanentJobError, type JobHandler } from '@/lib/jobs/types';

export type CardLeadData = {
  /** The rep's sign-in email, or null when unknown. */
  to: string | null;
  repFirstName: string;
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  note: string | null;
  cardUnverified: boolean;
  consentAt: string;
  notifiedAt: string | null;
};

export type NotifyCardLeadDeps = {
  load(cardId: string, email: string): Promise<CardLeadData | null>;
  send: Mailer;
  appUrl: string;
  markNotified(cardId: string, email: string): Promise<void>;
  log(event: string, details: Record<string, unknown>): void;
};

/**
 * "Tom shared their details" for a lead left on a card's portfolio (T-030). Same
 * email as a session's contact alert, plus where it came from. Idempotent: a lead
 * is alerted once, and the send is keyed so a retry cannot email twice.
 */
export function createNotifyCardLeadHandler(deps: NotifyCardLeadDeps): JobHandler {
  return async (context) => {
    const payload = context.job.payload as { card_id?: unknown; email?: unknown } | null;
    if (typeof payload?.card_id !== 'string' || typeof payload.email !== 'string')
      throw new PermanentJobError('notify_card_lead job has no lead');
    const { card_id: cardId, email } = payload as { card_id: string; email: string };

    const data = await deps.load(cardId, email);
    if (!data) {
      deps.log('card_lead_alert_skipped', { cardId, reason: 'missing' });
      return;
    }
    if (!data.to || data.notifiedAt) {
      deps.log('card_lead_alert_skipped', {
        cardId,
        reason: data.notifiedAt ? 'already_sent' : 'no_rep_email',
      });
      return;
    }

    const message = contactAlertEmail({
      repFirstName: data.repFirstName,
      prospectName: data.name,
      email: data.email,
      phone: data.phone,
      answers: [
        { label: 'Name', value: data.name },
        ...(data.company ? [{ label: 'Company', value: data.company }] : []),
        ...(data.note ? [{ label: 'Note', value: data.note }] : []),
        {
          label: 'Shared from',
          value: data.cardUnverified
            ? 'Your card portfolio (the card was written but not yet checked)'
            : 'Your card portfolio',
        },
      ],
      sessionUrl: new URL('/dashboard#shared-details', deps.appUrl).toString(),
    });
    const result = await context.step('send', 15_000, () =>
      deps.send({
        to: data.to!,
        ...message,
        replyTo: data.email,
        idempotencyKey: `notify_card_lead:${cardId}:${data.email}:${data.consentAt}`,
      }),
    );
    if (result === 'skipped') return;
    await context.step('record', 5_000, async () => {
      await deps.markNotified(cardId, email);
      return null;
    });
    deps.log('card_lead_alert', { cardId, result });
  };
}
