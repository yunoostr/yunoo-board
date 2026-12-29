import {
  type DesignElements,
  type DesignFile,
  withDesignOperations,
} from "@yunoo/client-runtime/state/design";
import {
  type DesignHistory,
  type DesignHistoryWay,
  designStep,
  designStepPage,
  makeDesignHistory,
  takeBackDesignStep,
} from "@yunoo/client-runtime/state/design-history";
import {
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  type DesignApplyInput,
  type DesignApplyResult,
  type DesignElement,
  DesignError,
  type DesignOperation,
  type DesignTarget,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { msg, useMessages } from "gt-react";
import { useState, useSyncExternalStore } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { releaseThreadUndoShortcut } from "~/hooks/showThreadUndoNotice";
import { randomUUID } from "~/lib/utils";
import { designEnvironment } from "~/state/design";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";

const isDesignError = Schema.is(DesignError);

/** Waits between two tries at a batch whose answer was lost, in milliseconds. */
const RETRY_WAITS = [500, 1500, 4000, 8000];
const REBASES = 3;

export type DesignSendOutcome =
  | { readonly type: "saved"; readonly result: DesignApplyResult }
  | { readonly type: "refused"; readonly error: DesignError }
  | { readonly type: "lost" };

/**
 * Sends one batch until the server says what became of it. When someone else changed the element
 * meanwhile, `isOnTop` puts this change over theirs. A deletion never goes on top, nor an undo: it
 * takes back one's own change, not what the person has not seen.
 */
export async function sendDesignBatch(
  apply: (input: DesignApplyInput) => Promise<DesignSendOutcome>,
  batch: DesignApplyInput,
  wait: (ms: number) => Promise<void>,
  isOnTop = true,
): Promise<DesignSendOutcome> {
  let input = batch;
  let rebases = 0;
  for (let lost = 0; ;) {
    const outcome = await apply(input);
    if (outcome.type === "lost" && lost < RETRY_WAITS.length) {
      await wait(RETRY_WAITS[lost++]!);
      continue;
    }
    if (outcome.type !== "refused" || outcome.error.reason !== "conflict" || rebases++ >= REBASES) {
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

/** Runs one piece of work after the other. */
function makeLine() {
  let last = Promise.resolve();
  return (work: () => Promise<void>) => {
    last = last.then(work);
  };
}

interface PendingBatch {
  /** The one it was sent with last: put on top of someone else's change, it gets another. */
  readonly batchId: string;
  readonly operations: ReadonlyArray<DesignOperation>;
  /** The deleted elements it brings back. */
  readonly restored: ReadonlyArray<DesignElement>;
  /** The file's revision that has it, once saved. */
  readonly revision: number | null;
}

const isShown = (batch: PendingBatch, file: DesignFile) =>
  file.batches.includes(batch.batchId) ||
  (batch.revision !== null && batch.revision <= file.revision);

const histories = new Map<string, DesignHistory>();
/** The history outlives the panel: closing it is no reason to lose what can be undone. */
function historyOf(fileKey: string): DesignHistory {
  let history = histories.get(fileKey);
  if (history === undefined) histories.set(fileKey, (history = makeDesignHistory()));
  return history;
}

/**
 * The file as the server has it, with what was just changed here on top. `fileKey` names it on this
 * device.
 */
export function useDesignFile(environmentId: EnvironmentId, target: DesignTarget, fileKey: string) {
  const messages = useMessages();
  const query = useEnvironmentQuery(designEnvironment.file({ environmentId, input: { target } }));
  const apply = useAtomCommand(designEnvironment.apply, { reportFailure: false });
  const [pending, setPending] = useState<ReadonlyArray<PendingBatch>>([]);
  // One batch at a time: the next one is made on the versions this one leaves.
  const [inLine] = useState(makeLine);
  /** The revisions this window made. */
  const [own] = useState(() => new Set<number>());
  const history = historyOf(fileKey);
  const canUndo = useSyncExternalStore(history.subscribe, () => history.last("undo") !== null);
  const canRedo = useSyncExternalStore(history.subscribe, () => history.last("redo") !== null);
  const file = query.data;
  const elements: DesignElements | null =
    file === null
      ? null
      : pending
          .filter((batch) => !isShown(batch, file))
          .reduce<DesignElements>(
            (shown, batch) => withDesignOperations(shown, batch.operations, batch.restored),
            file.elements,
          );

  const applyOnce = async (input: DesignApplyInput): Promise<DesignSendOutcome> => {
    const result = await apply({ environmentId, input });
    if (result._tag === "Success") return { type: "saved", result: result.value };
    if (isAtomCommandOutcomeUnknown(result)) return { type: "lost" };
    const error = squashAtomCommandFailure(result);
    return isDesignError(error) ? { type: "refused", error } : { type: "lost" };
  };

  const send = (
    batch: Pick<PendingBatch, "operations" | "restored">,
    {
      isOnTop,
      onFailed,
    }: {
      readonly isOnTop: boolean;
      readonly onFailed: (how: "refused" | "lost") => void;
    },
  ) => {
    const batchId = randomUUID();
    // The last thing done is what the undo shortcut takes back, here or in the list of threads.
    releaseThreadUndoShortcut();
    setPending((batches) => [
      ...batches.filter((each) => file === null || !isShown(each, file)),
      { batchId, ...batch, revision: null },
    ]);
    inLine(async () => {
      const operations = batch.operations.map((operation) =>
        operation.type === "delete"
          ? { ...operation, seenRevision: seenWithOwn(operation.seenRevision, own) }
          : operation,
      );
      let sentAs = batchId;
      const outcome = await sendDesignBatch(
        (input) => {
          const before = sentAs;
          sentAs = input.batchId;
          if (sentAs !== before) {
            setPending((batches) =>
              batches.map((each) =>
                each.batchId === before ? { ...each, batchId: input.batchId } : each,
              ),
            );
          }
          return applyOnce(input);
        },
        { target, batchId, operations },
        (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        isOnTop,
      );
      if (outcome.type === "saved") {
        const { revision } = outcome.result;
        own.add(revision);
        setPending((batches) =>
          batches.map((each) => (each.batchId === sentAs ? { ...each, revision } : each)),
        );
        return;
      }
      setPending((batches) => batches.filter((each) => each.batchId !== sentAs));
      onFailed(outcome.type);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: messages(
            outcome.type === "lost"
              ? msg("The change may not have been saved")
              : msg("The design was not changed"),
          ),
          description: messages(
            outcome.type === "lost"
              ? msg("The server did not answer. Check the connection, then try again.")
              : REFUSALS[outcome.error.reason],
          ),
        }),
      );
    });
  };

  const change = (operations: ReadonlyArray<DesignOperation>) => {
    if (elements === null) return;
    const entry = history.add(designStep(elements, withDesignOperations(elements, operations)));
    send(
      { operations, restored: [] },
      {
        isOnTop: true,
        // One whose answer was lost may be saved: it can still be undone if it is there.
        onFailed: (how) => {
          if (how === "refused") history.drop(entry);
        },
      },
    );
  };

  /** Undoes the last change of this window, or does it again. Returns the page that shows it. */
  const turn = (way: DesignHistoryWay): string | null => {
    const entry = history.last(way);
    if (entry === null || elements === null || file === null) return null;
    const { operations, restored, isWhole } = takeBackDesignStep(
      elements,
      entry.step,
      file.revision,
    );
    if (!isWhole || operations.length === 0) {
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: messages(
            operations.length === 0 ? msg("Nothing was changed") : msg("Only a part was changed"),
          ),
          description: messages(
            operations.length === 0
              ? msg("It is no longer as you left it, so it stays as it is.")
              : msg("The rest is no longer as you left it, so it stays as it is."),
          ),
        }),
      );
    }
    if (operations.length === 0) {
      history.drop(entry);
      return null;
    }
    const after = withDesignOperations(elements, operations, restored);
    const step = designStep(elements, after);
    const onFailed = history.turn(way, entry, step);
    send({ operations, restored }, { isOnTop: false, onFailed });
    return designStepPage(step, elements, after);
  };

  return {
    file,
    elements,
    failure: query.failure,
    error: query.error,
    refresh: query.refresh,
    change,
    canUndo,
    canRedo,
    turn,
  };
}
