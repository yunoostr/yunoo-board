import type { RuntimeRequestId, ScopedThreadRef } from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { useMessageTimeFormatter } from "../../features/threads/useMessageTimeFormatter";
import { useQuietThreadStructure } from "../../state/use-thread-detail";

/** A request of a thread, or of one of its sub-agents' threads. */
export interface ShownRequest {
  readonly requestId: RuntimeRequestId;
  readonly threadRef: ScopedThreadRef;
}

/**
 * What to say once a request on screen was answered somewhere else: on the computer, on another
 * phone or by another bot. Its buttons go away with it, so without a word it would have vanished.
 */
export function useClosedElsewhere(input: {
  readonly current: ShownRequest | null;
  /** The one being answered from this phone. */
  readonly answering: RuntimeRequestId | null;
  /** The person went on: the line has been seen. */
  readonly writing: boolean;
}): string | null {
  const gt = useGT();
  const formatTime = useMessageTimeFormatter();
  const { current, answering } = input;
  const [shown, setShown] = useState<ShownRequest | null>(null);
  const [answeredHere, setAnsweredHere] = useState<RuntimeRequestId | null>(null);
  if (current !== null && current.requestId !== shown?.requestId) setShown(current);
  else if (current === null && shown !== null && input.writing) setShown(null);
  if (answering !== null && answering !== answeredHere) setAnsweredHere(answering);

  const gone = current === null ? shown : null;
  const requests = useQuietThreadStructure(gone?.threadRef ?? null)?.projection.runtimeRequests;
  if (gone === null || gone.requestId === answeredHere) return null;
  const request = requests?.find(({ id }) => id === gone.requestId);
  if (request?.status !== "resolved" || request.resolvedAt === null) return null;
  const time = formatTime(DateTime.formatIso(request.resolvedAt));
  return request.decision === undefined
    ? gt`Answered elsewhere, at ${{ time }}`
    : request.decision === "decline" || request.decision === "cancel"
      ? gt`Refused elsewhere, at ${{ time }}`
      : gt`Allowed elsewhere, at ${{ time }}`;
}
