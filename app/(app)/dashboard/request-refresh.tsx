'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { pollRequests } from '@/lib/browser/request-poll';

const signature = (sessionIds: string[]) => [...new Set(sessionIds)].sort().join(',');

/**
 * Keeps Today honest while it is on screen: the same authenticated, visibility-aware poll the
 * contact inbox used, refreshing the page when the set of leads with an open ask changes.
 */
export function RequestRefresh({ sessionIds }: { sessionIds: string[] }) {
  const router = useRouter();
  const current = signature(sessionIds);
  const last = useRef(current);
  useEffect(() => {
    last.current = current;
  }, [current]);
  useEffect(
    () =>
      pollRequests<{ requests: { sessionId: string }[] }>('/api/requests', (value) => {
        const next = signature(value.requests.map((request) => request.sessionId));
        if (next === last.current) return;
        last.current = next;
        router.refresh();
      }),
    [router],
  );
  return null;
}
