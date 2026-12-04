import 'server-only';
import { serviceClient } from './service';

export type SharedDetails = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  note: string | null;
  cardCode: string | null;
  cardUnverified: boolean;
  createdAt: string;
};

/** Details visitors left on the rep's own cards, newest first. Scoped by owner. */
export async function listCardLeads(userId: string): Promise<SharedDetails[]> {
  const { data } = await serviceClient()
    .from('card_leads')
    .select('id, name, email, phone, company, note, card_unverified, created_at, cards(code)')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(200)
    .throwOnError();
  return (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    company: row.company,
    note: row.note,
    cardCode: row.cards?.code ?? null,
    cardUnverified: row.card_unverified,
    createdAt: row.created_at,
  }));
}

/** True when a lead owned by this rep was deleted. Another rep's lead is never touched. */
export async function deleteCardLead(userId: string, id: string): Promise<boolean> {
  const { data } = await serviceClient()
    .from('card_leads')
    .delete()
    .eq('id', id)
    .eq('user_id', userId)
    .select('id')
    .throwOnError();
  return (data ?? []).length > 0;
}
