/**
 * What was changed here and is on its way to the server, and what can be undone. Both outlive the
 * panel: closing it while the connection is lost is no reason to lose what was drawn.
 */
import type { DesignFile } from "@yunoo/client-runtime/state/design";
import {
  type DesignHistory,
  type DesignStep,
  DESIGN_PLACE,
  DESIGN_POSITION,
  isSameDesignElement,
  makeDesignHistory,
} from "@yunoo/client-runtime/state/design-history";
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
 * What an operation still says of an element that is no longer where it was seen: a text and any
 * other setting, not a place. A text says its size, and a turned one its place, as it was written.
 */
function withoutPlace(operation: DesignOperation): DesignOperation | null {
  if (operation.type !== "update") return null;
  const { props } = operation;
  if (!("runs" in props)) return DESIGN_PLACE.some((key) => key in props) ? null : operation;
  const kept = Object.entries(props).filter(([key]) => !DESIGN_POSITION.includes(key));
  return { ...operation, props: Object.fromEntries(kept) };
}

/** What this window did itself, and what it saw. */
export interface OwnDesignWork {
  /** The file's revision that has the last of it. */
  readonly revision: number;
  /** Whether an element is as this window left it. */
  readonly has: (element: DesignElement) => boolean;
  /** Whether something else holds an element than when the batch was made. */
  readonly isElsewhere: (element: DesignElement) => boolean;
  /** Whether a path has other points than when the batch was made. */
  readonly isRedrawn: (element: DesignElement) => boolean;
}
const NO_WORK: OwnDesignWork = {
  revision: 0,
  has: () => false,
  isElsewhere: () => false,
  isRedrawn: () => false,
};

/**
 * Sends the very same batch until the server answers: it applies it once. Over someone else's change
 * of the element, it goes on top if `isOnTop`; never a deletion or an undo, which only take back
 * what the person has seen. A deletion does take along what is their `own` work. A place is not
 * written in another holder than the one it was worked out in, nor the points of a path over others.
 */
export async function sendDesignBatch(
  apply: (input: DesignApplyInput) => Promise<DesignSendOutcome>,
  batch: DesignApplyInput,
  wait: (ms: number) => Promise<void>,
  isOnTop = true,
  own = NO_WORK,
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
    const { elements: changed, gone = [] } = outcome.error;
    if (changed === undefined || gone.length > 0) return outcome;
    const isBeforeOwn = input.operations.some(
      (operation) => operation.type === "delete" && operation.seenRevision < own.revision,
    );
    if (isBeforeOwn && changed.every(own.has)) {
      input = {
        target: batch.target,
        batchId: randomUUID(),
        operations: input.operations.map((operation) =>
          operation.type === "delete" ? { ...operation, seenRevision: own.revision } : operation,
        ),
      };
      continue;
    }
    if (!isOnTop || input.operations.some(({ type }) => type === "delete" || type === "restore")) {
      return outcome;
    }
    const now = new Map(changed.map((element) => [element.id, element]));
    // The points of a path are one setting: on top, they would take back someone else's.
    const isRedrawn = input.operations.some(
      (operation) =>
        operation.type === "update" &&
        "data" in operation.props &&
        now.has(operation.id) &&
        own.isRedrawn(now.get(operation.id)!),
    );
    if (isRedrawn) return outcome;
    const placed = new Set(input.operations.flatMap(({ type, id }) => (type === "move" ? id : [])));
    const operations = input.operations.map((operation) => {
      const element = now.get(operation.id);
      if (element === undefined || !("expectedVersion" in operation)) return operation;
      const kept =
        own.isElsewhere(element) && !placed.has(element.id) ? withoutPlace(operation) : operation;
      return kept && { ...kept, expectedVersion: element.version };
    });
    if (operations.includes(null)) return outcome;
    input = {
      target: batch.target,
      batchId: randomUUID(),
      operations: operations.filter((operation) => operation !== null),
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

export interface PendingBatch {
  /** Names it here for good. */
  readonly key: string;
  /** The one it was sent with last: sent again otherwise, it gets another. */
  readonly batchId: string;
  readonly operations: ReadonlyArray<DesignOperation>;
  /** The deleted elements it brings back. */
  readonly restored: ReadonlyArray<DesignElement>;
  /** What it does on the screen. */
  readonly step: DesignStep;
  readonly isOnTop: boolean;
  readonly onRefused: () => void;
  /** The file's revision that has it, once saved. */
  readonly revision: number | null;
}

/** Whether `file` has it, so it is no longer to be put on top. */
export const isShown = (batch: PendingBatch, file: DesignFile) =>
  file.batches.includes(batch.batchId) ||
  (batch.revision !== null && batch.revision <= file.revision);

/**
 * What is left of `batch` once those of `refused`, which it was made on, were not saved. It counts on
 * the versions that they leave, and a version is only a number: someone else's change may have it by
 * then. So a place and an undo do not go. A text and any other setting still do, on top. No deletion
 * goes: what those before it took out, or changed, may still be in what it deletes.
 */
function withoutRefused(
  batch: PendingBatch,
  refused: ReadonlyArray<PendingBatch>,
): PendingBatch | null {
  if (batch.operations.some(({ type }) => type === "delete")) return null;
  const changed = new Set<string>(
    refused.flatMap(({ operations, restored }) => [...operations, ...restored]).map(({ id }) => id),
  );
  // What it is put into counts too: its place was worked out from there.
  const isMadeOnThem = batch.operations.some(
    (operation) =>
      changed.has(operation.id) ||
      ("parentId" in operation && operation.parentId !== null && changed.has(operation.parentId)),
  );
  if (!isMadeOnThem) return batch;
  const missing = new Set(
    refused.flatMap(({ operations }) =>
      operations.flatMap(({ type, id }) => (type === "create" ? [id] : [])),
    ),
  );
  const operations: Array<DesignOperation> = [];
  for (const operation of batch.operations) {
    const kept = withoutPlace(operation);
    if (!batch.isOnTop || kept === null || missing.has(operation.id)) return null;
    operations.push(kept);
  }
  return { ...batch, operations };
}

export interface DesignOutbox {
  readonly history: DesignHistory;
  readonly pending: () => ReadonlyArray<PendingBatch>;
  readonly subscribe: (listener: () => void) => () => void;
  /** Shows a change on top of `file` and sends it, after those before it. */
  readonly send: (
    change: Pick<PendingBatch, "operations" | "restored" | "step" | "isOnTop" | "onRefused">,
    options: {
      readonly target: DesignTarget;
      readonly file: DesignFile;
      readonly apply: (input: DesignApplyInput) => Promise<DesignSendOutcome>;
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
  const patch = (key: string, change: Partial<PendingBatch>) =>
    setPending(pending.map((each) => (each.key === key ? { ...each, ...change } : each)));
  /** Takes a batch off the screen, with those after it that were made on it. */
  const refuse = (batch: PendingBatch, error: DesignError) => {
    const refused = [batch];
    const left: Array<PendingBatch> = [];
    const at = pending.findIndex(({ key }) => key === batch.key);
    for (const [index, each] of pending.entries()) {
      if (index === at) continue;
      const rest = index < at ? each : withoutRefused(each, refused);
      if (rest === null) refused.push(each);
      else left.push(rest);
    }
    setPending(left);
    for (const { onRefused } of refused) onRefused();
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(
          refused.length > 1
            ? msg("Several changes were not kept")
            : msg("The design was not changed"),
        ),
        description: m(REFUSALS[error.reason]),
      }),
    );
  };
  /** The elements as the changes made here left them. */
  const own = new Map<string, DesignElement>();
  let ownRevision = 0;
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
    send: (change, { target, file, apply }) => {
      const key = randomUUID();
      setPending([
        ...pending.filter((each) => !isShown(each, file)),
        { ...change, key, batchId: key, revision: null },
      ]);
      line = line.then(async () => {
        const batch = pending.find((each) => each.key === key);
        // One it was made on was refused, and it went along.
        if (batch === undefined) return;
        let late: ReturnType<typeof showLate> | undefined;
        const answer = await sendDesignBatch(
          (input) => {
            if (input.batchId !== key) patch(key, { batchId: input.batchId });
            return apply(input);
          },
          { target, batchId: key, operations: batch.operations },
          (ms) => {
            // A connection that comes right back needs no word.
            if (ms > RETRY_WAITS[0]!) late ??= showLate();
            return new Promise((resolve) => setTimeout(resolve, ms));
          },
          batch.isOnTop,
          {
            revision: ownRevision,
            has: (element) => isSameDesignElement(element, own.get(element.id)),
            isElsewhere: ({ id, parentId }) =>
              batch.step.changed.some(
                ({ before }) => before.id === id && before.parentId !== parentId,
              ),
            isRedrawn: ({ id, props }) =>
              batch.step.changed.some(
                ({ before }) => before.id === id && before.props.data !== props.data,
              ),
          },
        );
        if (late !== undefined) toastManager.close(late);
        if (answer.type === "refused") {
          refuse(batch, answer.error);
          return;
        }
        const { revision } = answer.result;
        ownRevision = revision;
        for (const { after } of batch.step.changed) own.set(after.id, after);
        for (const element of batch.step.created) own.set(element.id, element);
        patch(key, { revision });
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
