import { useState } from "react";

import { useDeadlinePassed } from "../../lib/clock";

const RETRY_FEEDBACK_MS = 8_000;

/** After a manual retry the button reads as connecting for a few seconds, whatever the phase says. */
export function useRetryFeedback() {
  const [retriedAt, setRetriedAt] = useState<number | null>(null);
  const over = useDeadlinePassed(retriedAt === null ? null : retriedAt + RETRY_FEEDBACK_MS);
  return {
    retrying: retriedAt !== null && !over,
    start: () => setRetriedAt(Date.now()),
  } as const;
}
