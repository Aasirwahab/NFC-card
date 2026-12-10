/**
 * "Did you send it?" after a handoff. PURE.
 *
 * A handoff (call, WhatsApp, email, LinkedIn) arms the prompt. The prompt then needs the rep to
 * actually leave the app (hidden) and come back (visible); only that return asks, and only once
 * for that handoff. A tap that never left the page (a link that failed to open) never asks.
 */
import { channelLabels, type RequestChannel } from '@/lib/domain/prospect-requests-view';

export type HandoffPhase = 'idle' | 'armed' | 'away';
export type PageEvent = 'handoff' | 'hidden' | 'visible' | 'reset';

export function nextHandoff(
  phase: HandoffPhase,
  event: PageEvent,
): { phase: HandoffPhase; ask: boolean } {
  switch (event) {
    case 'handoff':
      return { phase: 'armed', ask: false };
    case 'hidden':
      return { phase: phase === 'armed' ? 'away' : phase, ask: false };
    case 'visible':
      return phase === 'away' ? { phase: 'idle', ask: true } : { phase, ask: false };
    default:
      return { phase: 'idle', ask: false };
  }
}

export const sentPromptTitle = (first: string) =>
  `Did you send it to ${first === 'They' ? 'them' : first}?`;
export const sentPromptNote = (first: string) =>
  `Sent moves ${first === 'They' ? 'them' : first} to Waiting on them.`;

/** "You just came back from your call." / "...from WhatsApp." */
export function sentPromptBack(channel: RequestChannel | null): string {
  if (channel === 'call') return 'You just came back from your call.';
  if (channel === 'text') return 'You just came back from your text.';
  return `You just came back from ${channel ? channelLabels[channel] : 'the app'}.`;
}
