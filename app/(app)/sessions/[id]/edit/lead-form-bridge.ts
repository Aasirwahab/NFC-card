/**
 * Small seams between the Details form and the pieces around it, kept pure so they can be tested.
 */

/** "Yes, that's them" (a sibling of the form) tells the form which name the server now holds. */
export const NAME_CONFIRMED = 'insignar:name-confirmed';

export function announceConfirmedName(name: string, target: EventTarget = window) {
  target.dispatchEvent(new CustomEvent<string>(NAME_CONFIRMED, { detail: name }));
}

/** Calls `onName` for each confirmed name; returns the unsubscribe. */
export function onConfirmedName(onName: (name: string) => void, target: EventTarget = window) {
  const handler = (e: Event) => onName((e as CustomEvent<string>).detail);
  target.addEventListener(NAME_CONFIRMED, handler);
  return () => target.removeEventListener(NAME_CONFIRMED, handler);
}

/** The "Other" chip: take the rep to the "Shown to them" box and put the cursor in it. */
export function openNote(
  note: { scrollIntoView?: (o: ScrollIntoViewOptions) => void; focus: () => void } | null,
) {
  if (!note) return;
  note.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  note.focus();
}
