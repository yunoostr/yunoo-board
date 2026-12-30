import { combineTime } from "@yunoo/shared/designCombine";
import { useEffect, useRef, useState } from "react";

/** In milliseconds, how long it goes on without an end. The others then wait for a change. */
const MOST = 30_000;

/**
 * What `draw` makes, again and again while it has combinations left for another go. The time counts
 * from when there are some, for one `subject`.
 */
export function useCombining<Drawn extends { readonly isPending: boolean } | null>(
  subject: string | null,
  draw: (round: number) => Drawn,
): Drawn {
  const [round, setRound] = useState(0);
  const since = useRef<{ readonly subject: string | null; readonly isOver: () => boolean }>(null);
  // Given the round, so that what is drawn is not the one kept from the last.
  const drawn = draw(round);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a timer that lets the page answer before the next go
  useEffect(() => {
    if (drawn?.isPending !== true) {
      since.current = null;
      return;
    }
    if (since.current?.subject !== subject) since.current = { subject, isOver: combineTime(MOST) };
    if (since.current.isOver()) return;
    const timer = setTimeout(() => setRound((last) => last + 1));
    return () => clearTimeout(timer);
  }, [drawn, subject]);
  return drawn;
}
