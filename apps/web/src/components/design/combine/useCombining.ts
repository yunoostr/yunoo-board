import { combineTime } from "@yunoo/shared/designCombine";
import { useEffect, useState } from "react";

/** In milliseconds, how long a page may go on combining its shapes. Past it, the others wait. */
const MOST = 30_000;
const started = (subject: string | null) => ({
  subject,
  round: 0,
  isOver: combineTime(MOST),
  hasGivenUp: false,
});

/**
 * What `draw` makes, again and again until no combination is left for another go. `isWorking` says
 * that there will be one. Another `subject` starts over.
 */
export function useCombining<Drawn extends { readonly isPending: boolean } | null>(
  subject: string | null,
  draw: (round: number) => Drawn,
): { readonly drawn: Drawn; readonly isWorking: boolean } {
  const [state, setState] = useState(() => started(subject));
  if (state.subject !== subject) setState(started(subject));
  // Given the round, so that what is drawn is not the one kept from the last.
  const drawn = draw(state.round);
  const isWorking = drawn?.isPending === true && !state.hasGivenUp;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a timer that lets the page answer before the next go
  useEffect(() => {
    if (!isWorking) return;
    const timer = setTimeout(() =>
      setState({ ...state, round: state.round + 1, hasGivenUp: state.isOver() }),
    );
    return () => clearTimeout(timer);
  }, [isWorking, state]);
  return { drawn, isWorking };
}
