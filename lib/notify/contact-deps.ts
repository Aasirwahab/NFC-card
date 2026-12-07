import 'server-only';
import { serviceClient } from '@/lib/db/service';
import type { RequestChannel, RequestKind } from '@/lib/domain/prospect-requests-view';
import { parseContactFormAnswers } from '@/lib/domain/contact-form';
import { sendEmail } from '@/lib/email/mailer';
import { env } from '@/lib/env';
import type { AlertKind, NotifyContactDeps } from './contact';

const alertEvent: Record<AlertKind, string> = {
  contact: 'contact_alert_sent',
  request: 'request_alert_sent',
};

export function productionNotifyContactDeps(): NotifyContactDeps {
  const db = serviceClient();
  return {
    async load(sessionId) {
      const { data: session, error } = await db
        .from('sessions')
        .select(
          'status, user_id, prospect_name, prospect_submitted_email, prospect_submitted_phone, prospect_form_answers, prospect_consent_at',
        )
        .eq('id', sessionId)
        .maybeSingle();
      if (error) throw new Error(`contact alert session load failed: ${error.code}`);
      if (!session) return null;

      const [
        { data: profile, error: profileError },
        { data: user, error: userError },
        { data: request, error: requestError },
      ] = await Promise.all([
        db.from('profiles').select('full_name').eq('id', session.user_id).maybeSingle(),
        db.auth.admin.getUserById(session.user_id),
        db
          .from('prospect_requests')
          .select('kind, channel, contact_value, consent_at, status')
          .eq('session_id', sessionId)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);
      if (profileError || userError || requestError) throw new Error('contact alert lookup failed');
      const requestIsLatest =
        request &&
        (!session.prospect_consent_at ||
          Date.parse(request.consent_at) >= Date.parse(session.prospect_consent_at));
      // A withdrawn or completed request no longer needs an alert.
      if (requestIsLatest && request.status !== 'open') return null;
      const openRequest = requestIsLatest ? request : null;
      const answers = parseContactFormAnswers(session.prospect_form_answers);
      const fullName = profile?.full_name?.trim() || 'there';
      return {
        status: session.status,
        to: user?.user?.email ?? null,
        repFirstName: fullName.split(/\s+/)[0] ?? fullName,
        prospectName:
          answers.find((answer) => answer.label === 'Name')?.value || session.prospect_name,
        email: openRequest
          ? openRequest.channel === 'email'
            ? openRequest.contact_value
            : null
          : session.prospect_submitted_email,
        phone: openRequest
          ? openRequest.channel !== 'email'
            ? openRequest.contact_value
            : null
          : session.prospect_submitted_phone,
        answers: openRequest ? [] : answers,
        consentAt: openRequest?.consent_at ?? session.prospect_consent_at,
        request: openRequest
          ? {
              kind: openRequest.kind as RequestKind,
              channel: openRequest.channel as RequestChannel,
            }
          : undefined,
      };
    },
    async lastAlertAt(sessionId, kind) {
      const { data, error } = await db
        .from('session_events')
        .select('occurred_at')
        .eq('session_id', sessionId)
        .eq('type', alertEvent[kind])
        .order('occurred_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(`contact alert history load failed: ${error.code}`);
      return data?.occurred_at ?? null;
    },
    async recordAlert(sessionId, kind) {
      const { error } = await db
        .from('session_events')
        .insert({ session_id: sessionId, type: alertEvent[kind] });
      if (error) throw new Error(`contact alert record failed: ${error.code}`);
    },
    send: sendEmail,
    appUrl: env.NEXT_PUBLIC_APP_URL,
    log(event, details) {
      console.log(JSON.stringify({ event, ...details }));
    },
  };
}
