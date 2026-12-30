import type { ThreadStructure } from "@yunoo/client-runtime/state/shell";
import type { ScopedThreadRef } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { useEffect, useRef } from "react";

import { toastManager } from "../../ui/toast";

/**
 * Says that a request on screen was settled somewhere else: in the inbox, on the phone or by
 * another bot. Its card goes away with it, so without a word it would seem to have vanished.
 */
export function useClosedElsewhere({
  enabled,
  threadRef,
  requests,
  waitingIds,
  answeringIds,
}: {
  readonly enabled: boolean;
  readonly threadRef: ScopedThreadRef | null;
  /** Every request of the thread, null while it loads. */
  readonly requests: ThreadStructure["runtimeRequests"] | null;
  readonly waitingIds: ReadonlyArray<string>;
  /** Being answered from here. */
  readonly answeringIds: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const shown = useRef(new Set<string>());
  const answeredHere = useRef(new Set<string>());
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- tells once about a request the server closed, which no event of this page announces
  useEffect(() => {
    for (const id of answeringIds) answeredHere.current.add(id);
    if (requests === null) return;
    for (const id of waitingIds) shown.current.add(id);
    for (const request of requests) {
      if (request.status === "pending" || !shown.current.delete(request.id)) continue;
      if (answeredHere.current.has(request.id) || !enabled) continue;
      toastManager.add({
        type: "info",
        title:
          request.status !== "resolved"
            ? gt`This request is no longer waiting.`
            : request.decision === "decline" || request.decision === "cancel"
              ? gt`This request was refused elsewhere.`
              : request.decision === undefined
                ? gt`This request was answered elsewhere.`
                : gt`This request was allowed elsewhere.`,
        data: { threadRef },
      });
    }
  }, [answeringIds, enabled, gt, requests, threadRef, waitingIds]);
}
