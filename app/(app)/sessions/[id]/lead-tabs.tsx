import Link from 'next/link';
import signal from '../../signal.module.css';

export function LeadTabs({
  id,
  current,
  onPreview,
}: {
  id: string;
  current: 'edit' | 'preview';
  onPreview?: () => boolean;
}) {
  return (
    <nav className={signal.leadTabs} aria-label="Lead">
      <Link href={`/sessions/${id}/edit`} aria-current={current === 'edit' ? 'page' : undefined}>
        Details
      </Link>
      <Link
        href={`/sessions/${id}/preview`}
        aria-current={current === 'preview' ? 'page' : undefined}
        onNavigate={
          onPreview
            ? (event) => {
                if (onPreview()) event.preventDefault();
              }
            : undefined
        }
      >
        Their page
      </Link>
    </nav>
  );
}
