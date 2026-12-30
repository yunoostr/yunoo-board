import type { MessageId, ScopedThreadRef } from "@yunoo/contracts";
import { sentMessageFromToolItem } from "@yunoo/shared/toolOutput";
import { Atom } from "effect/reactivity";

import type { createEnvironmentThreadDetailAtoms } from "./threadDetail.ts";

type EnvironmentThreadDetailAtoms = ReturnType<typeof createEnvironmentThreadDetailAtoms>;

export interface CitedThreadSnapshot {
  readonly found: boolean;
  readonly hasMoreHistory: boolean;
  /** Loaded deferred turn folds; a page that opens one made progress toward the message. */
  readonly deferredTurnFolds: number;
  readonly loadFailed?: true;
}

type ThreadDetail<K extends keyof EnvironmentThreadDetailAtoms> = Atom.Type<
  ReturnType<EnvironmentThreadDetailAtoms[K]>
>;

/**
 * The cited thread as `loadCitedHistory` reads it, or null while it is still
 * settling. A thread that failed to load before any projection arrived counts
 * as settled, so the citation fails instead of waiting on the stream's retries.
 */
export function citedThreadSnapshot(input: {
  readonly thread: ThreadDetail<"quietThreadAtom">;
  readonly history: ThreadDetail<"historyAtom">;
  readonly status: ThreadDetail<"statusAtom">;
  readonly error: ThreadDetail<"errorAtom">;
  readonly messageId: string;
}): CitedThreadSnapshot | null {
  if (input.history.loading) return null;
  if (input.thread === null) {
    if (input.status === "deleted")
      return { found: false, hasMoreHistory: false, deferredTurnFolds: 0 };
    return input.error === null
      ? null
      : { found: false, hasMoreHistory: false, deferredTurnFolds: 0, loadFailed: true };
  }
  // Older pages merge into the visible turn items, not the message list.
  const found = input.thread.projection.visibleTurnItems.some(
    ({ item }) =>
      (item.type === "proposed_plan" && item.id === input.messageId) ||
      ((item.type === "assistant_message" || item.type === "user_message") &&
        item.messageId === input.messageId) ||
      (item.type === "dynamic_tool" &&
        item.id === input.messageId &&
        item.status === "completed" &&
        sentMessageFromToolItem(item) !== undefined),
  );
  const deferredTurnFolds = input.thread.projection.visibleTurnItems.filter(
    (row) => row.item.deferredWork?.deferredTurn === true,
  ).length;
  return {
    found,
    // A message the thread lacks can also sit in a gap a jump left or inside a deferred turn fold.
    hasMoreHistory:
      input.history.hasMoreHistory ||
      (input.history.gaps?.length ?? 0) > 0 ||
      deferredTurnFolds > 0,
    deferredTurnFolds,
  };
}

/** Whether a thread holds a message: false only once its whole history was looked at. */
export const createMessageHeldAtom = (
  details: Pick<
    EnvironmentThreadDetailAtoms,
    "quietThreadAtom" | "historyAtom" | "statusAtom" | "errorAtom"
  >,
) =>
  Atom.family(
    ({
      environmentId,
      threadId,
      messageId,
    }: ScopedThreadRef & { readonly messageId: MessageId }) => {
      const ref = { environmentId, threadId };
      return Atom.make((get): boolean | null => {
        const thread = citedThreadSnapshot({
          thread: get(details.quietThreadAtom(ref)),
          history: get(details.historyAtom(ref)),
          status: get(details.statusAtom(ref)),
          error: get(details.errorAtom(ref)),
          messageId,
        });
        if (thread === null || thread.loadFailed === true) return null;
        return thread.found || (thread.hasMoreHistory ? null : false);
      }).pipe(Atom.withLabel(`assistant-citation:held:${threadId}:${messageId}`));
    },
  );

/** Where a quoted message is, seen from the thread that quotes it. */
export type QuotePlace = "here" | "elsewhere" | "gone";

export function quotePlace(input: {
  /** The quoting thread holds the message. A copied thread holds its own copy, under the same id. */
  readonly held: boolean | null;
  /** The message was written in the quoting thread. */
  readonly ownThread: boolean;
  /** The server says the thread it was written in no longer exists. */
  readonly threadDeleted: boolean;
}): QuotePlace {
  if (input.held === true) return "here";
  if (input.ownThread) return input.held === false ? "gone" : "here";
  return input.threadDeleted ? "gone" : "elsewhere";
}
