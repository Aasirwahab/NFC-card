'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { CalendarDays, LayoutGrid, Plus, SlidersHorizontal } from 'lucide-react';
import { apiSend } from '@/lib/http/client';
import { ShowQr } from '@/components/show-qr';
import styles from './signal.module.css';

const tabs = [
  { href: '/dashboard', label: 'Board', Icon: LayoutGrid },
  { href: '/events', label: 'Events', Icon: CalendarDays },
  { href: '/settings', label: 'Setup', Icon: SlidersHorizontal },
];

export function RepNav() {
  const pathname = usePathname();
  const router = useRouter();
  const pendingId = useRef<string | null>(null);
  const creating = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function createLead() {
    if (creating.current) return;
    creating.current = true;
    setBusy(true);
    setError(null);
    pendingId.current ??= crypto.randomUUID();
    try {
      const { id } = await apiSend<{ id: string }>('/api/sessions', 'POST', {
        session_id: pendingId.current,
      });
      pendingId.current = null;
      router.push(`/sessions/${id}/edit`);
    } catch {
      setError('Could not create the lead. Tap New lead to try again.');
    } finally {
      creating.current = false;
      setBusy(false);
    }
  }
  if (pathname.startsWith('/sessions/')) return null;

  return (
    <footer data-app-chrome className={styles.dock}>
      {pathname === '/dashboard' ? (
        <div className={styles.boardActions}>
          <button
            type="button"
            className={styles.primary}
            onClick={() => void createLead()}
            disabled={busy}
          >
            <Plus size={20} aria-hidden="true" /> {busy ? 'Creating…' : 'New lead'}
          </button>
          <ShowQr label="My QR" variant="secondary" />
        </div>
      ) : null}
      {pathname === '/dashboard' && error ? (
        <p role="alert" className="text-crit text-sm">
          {error}
        </p>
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
