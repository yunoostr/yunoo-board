/** How long the buttons must have been what they are before a press on one counts. */
export const ANSWER_SETTLE_MS = 450;

/**
 * Lets a press answer only when it was meant for the button on screen: not one that lands as the
 * button takes the place of another, and not the second of a pair. A press that comes too early
 * starts the wait again, so tapping on and on never ends in an answer.
 */
export function makeAnswerGuard(now: () => number = () => performance.now()) {
  let since = now();
  let shown: string | null = null;
  return {
    /** Told on each commit what the buttons are. */
    show: (buttons: string) => {
      if (buttons === shown) return;
      shown = buttons;
      since = now();
    },
    claim: () => {
      const at = now();
      const settled = at - since > ANSWER_SETTLE_MS;
      since = at;
      return settled;
    },
  };
}
