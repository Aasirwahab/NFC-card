'use client';

import { useEffect } from 'react';
import { apiSend } from '@/lib/http/client';

/** Tells the server this browser opened the card, so it can hold the removal token. */
export function VisitMark({ code }: { code: string }) {
  useEffect(() => {
    void apiSend(`/api/landing/${code}/visit`, 'POST', {}).catch(() => undefined);
  }, [code]);
  return null;
}
