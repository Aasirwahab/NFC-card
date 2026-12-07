'use client';

import styles from '@/app/ui-slice.module.css';
import { replyInsteadLabel, replyLabel } from '@/lib/landing/cta';
import { useCtaChain } from './cta-chain';

/**
 * "Reply to {rep}": opens the follow-up sheet (ProspectRequest), the page's one
 * consented way to ask the rep to get in touch. Nothing is sent from here.
 * As the primary action when the rep has no calendar; as a quiet text link under Book.
 */
export function ReplyAction({ first, quiet = false }: { first: string; quiet?: boolean }) {
  const { requestReply } = useCtaChain();
  return quiet ? (
    <button
      id="page-action-reply"
      type="button"
      aria-haspopup="dialog"
      className={styles.replyLink}
      onClick={requestReply}
    >
      {replyInsteadLabel(first)}
    </button>
  ) : (
    <button
      id="page-action-reply"
      type="button"
      aria-haspopup="dialog"
      className={styles.primaryAction}
      onClick={requestReply}
    >
      {replyLabel(first)}
    </button>
  );
}
