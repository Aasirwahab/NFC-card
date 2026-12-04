import 'server-only';
import { serviceClient } from '@/lib/db/service';
import { sendEmail } from '@/lib/email/mailer';
import { env } from '@/lib/env';
import type { NotifyCardLeadDeps } from './card-lead';

export function productionNotifyCardLeadDeps(): NotifyCardLeadDeps {
  const db = serviceClient();
  return {
    async load(cardId, email) {
      const { data: lead, error } = await db
        .from('card_leads')
        .select(
          'user_id, name, email, phone, company, note, card_unverified, consent_at, notified_at',
        )
        .eq('card_id', cardId)
        .eq('email', email)
        .maybeSingle();
      if (error) throw new Error(`card lead load failed: ${error.code}`);
      if (!lead) return null;
      const [{ data: profile, error: profileError }, { data: user, error: userError }] =
        await Promise.all([
          db.from('profiles').select('full_name').eq('id', lead.user_id).maybeSingle(),
          db.auth.admin.getUserById(lead.user_id),
        ]);
      if (profileError || userError) throw new Error('card lead lookup failed');
      const fullName = profile?.full_name?.trim() || 'there';
      return {
        to: user?.user?.email ?? null,
        repFirstName: fullName.split(/\s+/)[0] ?? fullName,
        name: lead.name,
        email: lead.email,
        phone: lead.phone,
        company: lead.company,
        note: lead.note,
        cardUnverified: lead.card_unverified,
        consentAt: lead.consent_at,
        notifiedAt: lead.notified_at,
      };
    },
    async markNotified(cardId, email) {
      const { error } = await db
        .from('card_leads')
        .update({ notified_at: new Date().toISOString() })
        .eq('card_id', cardId)
        .eq('email', email);
      if (error) throw new Error(`card lead mark failed: ${error.code}`);
    },
    send: sendEmail,
    appUrl: env.NEXT_PUBLIC_APP_URL,
    log(event, details) {
      console.log(JSON.stringify({ event, ...details }));
    },
  };
}
