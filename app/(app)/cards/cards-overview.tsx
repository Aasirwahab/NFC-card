'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CardCodeLookup } from '@/components/card-code-lookup';
import { ShowQr } from '@/components/show-qr';
import { TapGuide } from '@/components/tap-guide';
import { Button } from '@/components/ui/button';
import { printedCode } from '@/lib/cards/issue-batch';
import { normaliseCode } from '@/lib/domain/codes';
import { apiSend } from '@/lib/http/client';
import styles from '../signal.module.css';

type Batch = { id: string; label: string | null; size: number; created_at: string };
type Card = {
  code: string;
  status: string;
  verified: boolean;
  session: { id: string; prospect_name: string | null } | null;
};

export function CardsOverview({ batches, cards }: { batches: Batch[]; cards: Card[] }) {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [disabledCards, setDisabledCards] = useState<string[]>([]);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const current = cards.map((card) =>
    disabledCards.includes(card.code) ? { ...card, status: 'voided' } : card,
  );
  const query = normaliseCode(search);
  const matches = current.filter(({ code }) => code.includes(query));

  async function markLost(card: Card) {
    const code = printedCode(card.code);
    const name = card.session?.prospect_name?.trim();
    const outcome = 'Taps will show your public profile only.';
    if (
      !window.confirm(`Mark card ${code}${name ? `, given to ${name},` : ''} as lost? ${outcome}`)
    ) {
      return;
    }

    setBusy(card.code);
    setMessage(null);
    try {
      if (card.session) {
        await apiSend(`/api/sessions/${card.session.id}/void`, 'POST');
      } else {
        await apiSend('/api/cards/lost', 'POST', { code: card.code });
      }
      setDisabledCards((codes) => [...codes, card.code]);
      setMessage({
        ok: true,
        text: `Card ${code} disabled — taps will show your public profile only.`,
      });
      router.refresh();
    } catch {
      setMessage({
        ok: false,
        text: `Could not mark card ${code} lost. Check its updated status and try again.`,
      });
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <section className="grid grid-cols-3 gap-2" aria-label="Card stock">
        <Stat
          label="In stock"
          value={current.filter((card) => card.status === 'available' && card.verified).length}
        />
        <Stat
          label="Handed out"
          value={current.filter((card) => card.status === 'assigned').length}
        />
        <Stat label="Lost" value={current.filter((card) => card.status === 'voided').length} />
      </section>

      <section className={`${styles.tile} grid justify-items-start gap-3`}>
        <CardCodeLookup className="w-full" />
        <ShowQr label="My QR" variant="secondary" />
      </section>

      <section className="grid gap-2" aria-labelledby="card-list-heading">
        <h2 id="card-list-heading" className={styles.label}>
          Your cards
        </h2>
        {cards.length > 0 ? (
          <input
            type="search"
            className={styles.leadSearch}
            aria-label="Search cards by code"
            placeholder="Search by card code"
            autoComplete="off"
            spellCheck={false}
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setMessage(null);
            }}
          />
        ) : (
          <p>No cards have been issued to you yet.</p>
        )}
        <div role="status" className={message ? (message.ok ? 'text-ok' : 'text-crit') : 'sr-only'}>
          {message?.text ?? (query ? `${matches.length} cards found.` : null)}
        </div>
        {query && matches.length === 0 ? <p>No cards match this code.</p> : null}
        <ul className="grid gap-2">
          {matches.map((card) => {
            const code = printedCode(card.code);
            const lost = card.status === 'voided';
            const assigned = card.status === 'assigned';
            const name = card.session?.prospect_name?.trim();
            const leadUnavailable = assigned && !card.session;
            return (
              <li
                key={card.code}
                className={`${styles.tile} flex flex-wrap items-center justify-between gap-x-4`}
              >
                <div className="min-w-0">
                  <Link
                    href={`/c/${card.code}`}
                    prefetch={false}
                    className="font-mono font-semibold underline underline-offset-4"
                  >
                    {code}
                  </Link>
                  <p className={lost ? 'text-crit' : 'text-ink-2'}>
                    {lost
                      ? 'Lost'
                      : assigned
                        ? name
                          ? `Given to ${name}`
                          : 'Handed out'
                        : card.verified
                          ? 'In stock'
                          : 'Awaiting verification'}
                  </p>
                  {leadUnavailable ? <p className="text-ink-2">Lead unavailable</p> : null}
                </div>
                {!lost ? (
                  <Button
                    type="button"
                    variant="secondary"
                    aria-label={busy === card.code ? undefined : `Mark lost: card ${code}`}
                    disabled={busy !== null || leadUnavailable}
                    onClick={() => void markLost(card)}
                  >
                    {busy === card.code ? 'Saving…' : 'Mark lost'}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      <section className={styles.tile}>
        <TapGuide />
      </section>

      {batches.length > 0 ? (
        <section className="grid gap-2">
          <h2 className={styles.label}>Issued to you</h2>
          <ul className="grid gap-2">
            {batches.map((batch) => (
              <li key={batch.id} className={styles.tile}>
                <p className="font-medium">{batch.label || 'Card batch'}</p>
                <p className="text-ink-2">
                  {batch.size} cards ·{' '}
                  {new Date(batch.created_at).toLocaleDateString('en-GB', { timeZone: 'UTC' })}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className={styles.tile}>
      <p className={styles.label}>{label}</p>
      <p className={`${styles.number} text-4xl`}>{value}</p>
    </div>
  );
}
