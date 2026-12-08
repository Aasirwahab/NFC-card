import { BackLink } from '@/components/back-link';
import { readMany } from '@/lib/db/read';
import { requireRep } from '@/lib/db/server';
import { serviceClient } from '@/lib/db/service';
import { CardsOverview } from './cards-overview';

export const metadata = { title: 'Cards' };
export const dynamic = 'force-dynamic';

/**
 * The rep's cards (operating model v2). We issue batches to a rep's account with
 * `npm run cards:issue`; the rep sees what they hold and can open a card by code.
 */
export default async function CardsPage() {
  const rep = await requireRep();
  const db = serviceClient();

  const [batchResult, cardResult] = await Promise.all([
    db
      .from('card_batches')
      .select('id, label, size, created_at')
      .eq('user_id', rep.userId)
      .order('created_at', { ascending: false }),
    db
      .from('cards')
      .select('status, verified_at')
      .eq('user_id', rep.userId)
      .is('screen_issued_at', null),
  ]);
  const batches = readMany('rep card batches read', batchResult);
  const cards = readMany('rep cards read', cardResult);
  const count = (status: string) => cards.filter((c) => c.status === status).length;

  return (
    <div>
      <BackLink href="/dashboard">Today</BackLink>
      <div className="mt-3">
        <CardsOverview
          batches={batches}
          inStock={cards.filter((c) => c.status === 'available' && c.verified_at).length}
          handedOut={count('assigned')}
          lost={count('voided')}
        />
      </div>
    </div>
  );
}
