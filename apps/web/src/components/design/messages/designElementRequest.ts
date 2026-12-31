/** An element or a page someone asked to see from a chat, until its design is on the screen. */
import type { DesignElementContextRecord, DesignTarget } from "@yunoo/contracts";
import { useSyncExternalStore } from "react";

export type DesignElementRequest = Pick<
  DesignElementContextRecord,
  "environmentId" | "elementId"
> & {
  /** Null for the one that opens beside the thread, whichever that is. */
  readonly design: DesignTarget | null;
  /** The page it was on: shown when the element is gone. */
  readonly pageId?: string;
  /** The thread the message is in: its design panel answers. */
  readonly threadKey: string;
};

let request: DesignElementRequest | null = null;
const listeners = new Set<() => void>();

const put = (next: DesignElementRequest | null) => {
  request = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const requestDesignElement = put;

/** It is answered, or nobody waits for it any more. */
export const settleDesignElementRequest = (settled: DesignElementRequest) => {
  if (request === settled) put(null);
};

export const useDesignElementRequest = (threadKey: string): DesignElementRequest | null =>
  useSyncExternalStore(subscribe, () => (request?.threadKey === threadKey ? request : null));
