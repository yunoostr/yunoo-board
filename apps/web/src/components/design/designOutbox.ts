/**
 * What was changed here and is on its way to the server, and what can be undone. Both outlive the
 * panel: closing it while the connection is lost is no reason to lose what was drawn.
 */
import type { DesignFile } from "@yunoo/client-runtime/state/design";
import { type DesignHistory, makeDesignHistory } from "@yunoo/client-runtime/state/design-history";
import {
  type DesignApplyInput,
  type DesignApplyResult,
  type DesignElement,
  type DesignError,
  type DesignOperation,
  type DesignTarget,
} from "@yunoo/contracts";
import { msg } from "gt-react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { m } from "~/i18n/messages";
import { randomUUID } from "~/lib/utils";

/** Waits between two tries at a batch without an answer, in milliseconds. The last one goes on. */
const RETRY_WAITS = [500, 1500, 4000];
const REBASES = 3;

export type DesignAnswer =
  | { readonly type: "saved"; readonly result: DesignApplyResult }
  | { readonly type: "refused"; readonly error: DesignError };
/** `lost`: there is no connection, or it went before the answer came. */
export type DesignSendOutcome = DesignAnswer | { readonly type: "lost" };

/**
 * Sends one batch until the server says what became of it, for as long as it takes: only the server
 * says that a change is not in the file. It is the very same batch each time, so it is applied once
 * even when it had been received. When someone else changed the element
 * meanwhile, `isOnTop` puts this change over theirs. A deletion never goes on top, nor an undo: it
 * takes back one's own change, not what the person has not seen.
 */
export async function sendDesignBatch(
  apply: (input: DesignApplyInput) => Promise<DesignSendOutcome>,
  batch: DesignApplyInput,
  wait: (ms: number) => Promise<void>,
  isOnTop = true,
): Promise<DesignAnswer> {
  let input = batch;
  let rebases = 0;
  for (let lost = 0; ;) {
    const outcome = await apply(input);
    if (outcome.type === "lost") {
      await wait(RETRY_WAITS[Math.min(lost++, RETRY_WAITS.length - 1)]!);
      continue;
    }
    if (outcome.type === "saved" || outcome.error.reason !== "conflict" || rebases++ >= REBASES) {
      return outcome;
    }
    const now = new Map(outcome.error.elements?.map(({ id, version }) => [id, version]));
    const isMissing = outcome.error.elements === undefined || (outcome.error.gone?.length ?? 0) > 0;
    if (
      !isOnTop ||
      isMissing ||
      input.operations.some(({ type }) => type === "delete" || type === "restore")
    ) {
      return outcome;
    }
    input = {
      target: batch.target,
      batchId: randomUUID(),
      operations: input.operations.map((operation) =>
        "expectedVersion" in operation && now.has(operation.id)
          ? { ...operation, expectedVersion: now.get(operation.id)! }
          : operation,
      ),
    };
  }
}

const REFUSALS = {
  off: msg("Design is turned off on this server."),
  "not-found": msg("This design is gone."),
  "not-allowed": msg("You cannot change this design from here."),
  conflict: msg("It changed meanwhile. Look at it again before you change it."),
  invalid: msg("The server refused this change."),
  "batch-reused": msg("The server refused this change."),
  "newer-format": msg(
    "A newer version of Yunoo made this design. Update this server to change it.",
  ),
  storage: msg("The server could not save it."),
} as const;

/**
 * What was seen when a deletion was asked for includes one's own changes that were still on their
 * way: those saved right after `seen`, with nobody else's in between.
 */
export function seenWithOwn(seen: number, own: ReadonlySet<number>): number {
  let revision = seen;
  while (own.has(revision + 1)) revision++;
  return revision;
}

export interface PendingBatch {
  /** The one it was sent with last: put on top of someone else's change, it gets another. */
  readonly batchId: string;
  readonly operations: ReadonlyArray<DesignOperation>;
  /** The deleted elements it brings back. */
  readonly restored: ReadonlyArray<DesignElement>;
  /** The file's revision that has it, once saved. */
  readonly revision: number | null;
}

/** Whether `file` has it, so it is no longer to be put on top. */
export const isShown = (batch: PendingBatch, file: DesignFile) =>
  file.batches.includes(batch.batchId) ||
  (batch.revision !== null && batch.revision <= file.revision);

export interface DesignOutbox {
  readonly history: DesignHistory;
  readonly pending: () => ReadonlyArray<PendingBatch>;
  readonly subscribe: (listener: () => void) => () => void;
  /** Shows a change on top of `file` and sends it, after those before it. */
  readonly send: (
    change: Pick<PendingBatch, "operations" | "restored">,
    options: {
      readonly target: DesignTarget;
      readonly file: DesignFile;
      readonly apply: (input: DesignApplyInput) => Promise<DesignSendOutcome>;
      readonly isOnTop: boolean;
      readonly onRefused: () => void;
    },
  ) => void;
}

export function makeDesignOutbox(): DesignOutbox {
  let pending: ReadonlyArray<PendingBatch> = [];
  const listeners = new Set<() => void>();
  const setPending = (next: ReadonlyArray<PendingBatch>) => {
    pending = next;
    for (const listener of listeners) listener();
  };
  /** The revisions made from here. */
  const own = new Set<number>();
  // One batch at a time: the next one is made on the versions this one leaves.
  let line = Promise.resolve();
  const history = makeDesignHistory();

  return {
    history,
    pending: () => pending,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send: (change, { target, file, apply, isOnTop, onRefused }) => {
      const batchId = randomUUID();
      setPending([
        ...pending.filter((each) => !isShown(each, file)),
        { batchId, ...change, revision: null },
      ]);
      line = line.then(async () => {
        const operations = change.operations.map((operation) =>
          operation.type === "delete"
            ? { ...operation, seenRevision: seenWithOwn(operation.seenRevision, own) }
            : operation,
        );
        let sentAs = batchId;
        let late: ReturnType<typeof showLate> | undefined;
        const answer = await sendDesignBatch(
          (input) => {
            const before = sentAs;
            sentAs = input.batchId;
            if (sentAs !== before) {
              setPending(
                pending.map((each) =>
                  each.batchId === before ? { ...each, batchId: input.batchId } : each,
                ),
              );
            }
            return apply(input);
          },
          { target, batchId, operations },
          (ms) => {
            // A connection that comes right back needs no word.
            if (ms > RETRY_WAITS[0]!) late ??= showLate();
            return new Promise((resolve) => setTimeout(resolve, ms));
          },
          isOnTop,
        );
        if (late !== undefined) toastManager.close(late);
        if (answer.type === "saved") {
          const { revision } = answer.result;
          own.add(revision);
          setPending(
            pending.map((each) => (each.batchId === sentAs ? { ...each, revision } : each)),
          );
          return;
        }
        setPending(pending.filter((each) => each.batchId !== sentAs));
        onRefused();
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: m(msg("The design was not changed")),
            description: m(REFUSALS[answer.error.reason]),
          }),
        );
      });
    },
  };
}

const showLate = () =>
  toastManager.add(
    stackedThreadToast({
      type: "warning",
      title: m(msg("Your drawing is not saved yet")),
      description: m(
        msg("Keep Yunoo open: your changes will be sent when the connection is back."),
      ),
      timeout: 0,
    }),
  );

const outboxes = new Map<string, DesignOutbox>();
/** `fileKey` names a design file on this device. */
export function designOutbox(fileKey: string): DesignOutbox {
  let outbox = outboxes.get(fileKey);
  if (outbox === undefined) outboxes.set(fileKey, (outbox = makeDesignOutbox()));
  return outbox;
}
