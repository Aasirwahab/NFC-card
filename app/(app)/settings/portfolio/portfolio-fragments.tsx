'use client';

import { useEffect, useRef, type ReactNode } from 'react';

function revealFragment(root: HTMLElement | null, hash: string) {
  if (!hash || !root) return;

  let id: string;
  try {
    id = decodeURIComponent(hash.slice(1));
  } catch {
    return;
  }

  const target = document.getElementById(id);
  const panel = target?.closest('details');
  if (!target || !panel || !root.contains(panel)) return;
  panel.open = true;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'start' });
}

export function PortfolioFragments({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const revealCurrent = () => revealFragment(root.current, window.location.hash);
    revealCurrent();
    window.addEventListener('hashchange', revealCurrent);
    return () => window.removeEventListener('hashchange', revealCurrent);
  }, []);

  return (
    <div
      ref={root}
      className={className}
      onClick={(event) => {
        if (
          event.defaultPrevented ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        const link = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
        if (link) revealFragment(root.current, link.getAttribute('href') ?? '');
      }}
    >
      {children}
    </div>
  );
}
