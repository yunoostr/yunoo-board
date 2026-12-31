import { useLayoutEffect, useState } from "react";

/**
 * What a row shows. When `key` changes, what stood there stays until the list was told, through
 * `onFold`, what to hold in place while the row changes height.
 */
export function useHeldChange<Shown>(shown: Shown, key: string, onFold: () => void): Shown {
  const [held, setHeld] = useState({ key, shown });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the native list has to hold its place before the row of another height is drawn
  useLayoutEffect(() => {
    if (held.key === key) return;
    onFold();
    // oxlint-disable-next-line react/set-state-in-effect -- the state changes once the list was told
    setHeld({ key, shown });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- it changes once for each key, whatever the feed hands meanwhile
  }, [key]);
  return held.key === key ? shown : held.shown;
}
