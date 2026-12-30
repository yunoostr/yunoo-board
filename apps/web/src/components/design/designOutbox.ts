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
 * Sends the very same batch until the server answers: it applies it once. Over someone else's change
 * of the element, it goes on top if `isOnTop`; never a deletion or an undo, which only take back
 * what the person has seen.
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
function seenWithOwn(seen: number, own: ReadonlySet<number>): number {
  let revision = seen;
  while (own.has(revision + 1)) revision++;
  return revision;
}

export interface PendingBatch {
  /** Names it here for good. */
  readonly key: string;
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

type Change = Pick<PendingBatch, "operations" | "restored">;

const changedIn = ({ operations, restored }: Change): ReadonlySet<string> =>
  new Set([...operations, ...restored].map(({ id }) => id));
/** What it is put into counts too: its place was worked out from there. */
const countsOn = ({ operations }: Change): ReadonlyArray<string> =>
  operations.flatMap((operation) =>
    "parentId" in operation && operation.parentId !== null
      ? [operation.id, operation.parentId]
      : [operation.id],
  );

export interface DesignOutbox {
  readonly history: DesignHistory;
  readonly pending: () => ReadonlyArray<PendingBatch>;
  readonly subscribe: (listener: () => void) => () => void;
  /** Shows a change on top of `file` and sends it, after those before it. */
  readonly send: (
    change: Change,
    options: {
      readonly target: DesignTarget;
      readonly file: DesignFile;
      /** The changes on their way that it was made on, by their `key`. */
      readonly madeOn: ReadonlyArray<string>;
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
  /** The elements of each change that was not saved, by its `key`. */
  const unsaved = new Map<string, ReadonlySet<string>>();
  const history = makeDesignHistory();

  return {
    history,
    pending: () => pending,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send: (change, { target, file, madeOn, apply, isOnTop, onRefused }) => {
      const batchId = randomUUID();
      const key = batchId;
      const takeOff = () => {
        unsaved.set(key, changedIn(change));
        setPending(pending.filter((each) => each.key !== key));
        onRefused();
      };
      setPending([
        ...pending.filter((each) => !isShown(each, file)),
        { key, batchId, ...change, revision: null },
      ]);
      line = line.then(async () => {
        // It counts on the versions that those before it leave, and a version is only a number: when
        // one was not saved, someone else's change may have taken it. The message is about them all.
        const elements = countsOn(change);
        if (madeOn.some((each) => elements.some((id) => unsaved.get(each)?.has(id) === true))) {
          takeOff();
          return;
        }
        const operations = change.operations.map((operation) =>
          operation.type === "delete"
            ? { ...operation, seenRevision: seenWithOwn(operation.seenRevision, own) }
            : operation,
        );
        let late: ReturnType<typeof showLate> | undefined;
        const answer = await sendDesignBatch(
          (input) => {
            if (input.batchId !== batchId) {
              setPending(
                pending.map((each) =>
                  each.key === key ? { ...each, batchId: input.batchId } : each,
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
          setPending(pending.map((each) => (each.key === key ? { ...each, revision } : each)));
          return;
        }
        takeOff();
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
