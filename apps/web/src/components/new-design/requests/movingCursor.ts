/** How long a card may take to come up where the cursor of the one that left goes on. */
const MOVE_MS = 1_000;

/** Where the cursor stood in the question card that left the page last. */
let left: {
  readonly requestId: string;
  readonly at: number;
  /** Null for a cursor on the card itself, not in its text. */
  readonly selection: readonly [start: number, end: number] | null;
} | null = null;

/** Call it as a card goes, while it is still on the page. */
export function leaveCursor(requestId: string, card: HTMLElement | null) {
  const focused = document.activeElement;
  if (card === null || !card.contains(focused)) return;
  left = {
    requestId,
    at: performance.now(),
    selection:
      focused instanceof HTMLTextAreaElement
        ? [focused.selectionStart, focused.selectionEnd]
        : null,
  };
}

/** Whether the card that just left held the cursor. */
export const isCursorMoving = (requestId: string) =>
  left?.requestId === requestId && performance.now() - left.at < MOVE_MS;

/** Puts the cursor back in the card that comes up in place of the one that left. */
export function takeCursor(
  requestId: string,
  card: HTMLElement | null,
  field: HTMLTextAreaElement | null,
) {
  // The list of the conversation takes its card away only after the other one has come.
  const other = document.activeElement?.closest<HTMLElement>("[data-question-card]") ?? null;
  if (other !== null && other !== card && other.dataset.questionCard === requestId) {
    leaveCursor(requestId, other);
  } else if (document.activeElement !== null && document.activeElement !== document.body) {
    // They went on to something else meanwhile.
    return;
  }
  if (left === null || !isCursorMoving(requestId)) return;
  if (left.selection === null || field === null) {
    card?.focus({ preventScroll: true });
    return;
  }
  field.focus({ preventScroll: true });
  field.setSelectionRange(...left.selection);
}
