import { useState } from "react";

import type { BouilleState } from "@yunoo/client-runtime/bouille/drawing";

/**
 * Whether a bouille's badge pops in: only when the same face changes to a shown state. A face that
 * starts showing another bot (a recycled list row) appears in its state as is, like a new one.
 */
export function useBadgePop(identity: string, state: BouilleState) {
  const [shown, setShown] = useState({ identity, state });
  const [pop, setPop] = useState(false);
  if (shown.identity !== identity || shown.state !== state) {
    setPop(shown.identity === identity && state !== "idle");
    setShown({ identity, state });
  }
  return pop;
}
