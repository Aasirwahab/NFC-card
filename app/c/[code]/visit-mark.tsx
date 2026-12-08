'use client';

import { useEffect } from 'react';

/** Tells the server this browser opened the card, so it can hold the removal token. */
export function VisitMark({ code }: { code: string }) {
  useEffect(() => {
    fetch(`/api/landing/${code}/visit`, { method: 'POST', credentials: 'same-origin' }).catch(
      () => undefined,
    );
  }, [code]);
  return null;
}
