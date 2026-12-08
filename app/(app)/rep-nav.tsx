'use client';

import { useId, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CalendarDays, LayoutGrid, Plus, SlidersHorizontal } from 'lucide-react';
import { CardCodeLookup } from '@/components/card-code-lookup';
import { ShowQr } from '@/components/show-qr';
import { Button } from '@/components/ui/button';
import styles from './signal.module.css';

const tabs = [
  { href: '/dashboard', label: 'Board', Icon: LayoutGrid },
  { href: '/events', label: 'Events', Icon: CalendarDays },
  { href: '/settings', label: 'Setup', Icon: SlidersHorizontal },
];

export function RepNav() {
  const pathname = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  if (pathname.startsWith('/sessions/')) return null;

  return (
    <footer data-app-chrome className={styles.dock}>
      {pathname === '/dashboard' ? (
        <div className={styles.boardActions}>
          <button
            type="button"
            className={styles.primary}
            onClick={() => dialog.current?.showModal()}
          >
            <Plus size={20} aria-hidden="true" /> New lead
          </button>
          <ShowQr label="My QR" variant="secondary" />
          <dialog ref={dialog} aria-labelledby={heading} className={styles.newLead}>
            <h2 id={heading} className="text-xl font-semibold">
              New lead
            </h2>
            <p className="my-3">
              Tap your physical card with this phone to register it, or enter its printed number.
            </p>
            <CardCodeLookup label="Card number" />
            <form method="dialog" className="mt-3">
              <Button variant="secondary">Close</Button>
            </form>
          </dialog>
        </div>
      ) : null}
      <nav aria-label="Main" className={styles.tabs}>
        {tabs.map(({ href, label, Icon }) => {
          const selected =
            pathname === href ||
            pathname.startsWith(`${href}/`) ||
            (href === '/settings' && pathname === '/cards');
          return (
            <Link key={href} href={href} aria-current={selected ? 'page' : undefined}>
              <Icon size={18} aria-hidden="true" /> {label}
            </Link>
          );
        })}
      </nav>
    </footer>
  );
}
