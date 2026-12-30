import {
  type DesignElements,
  type DesignFile,
  withDesignOperations,
} from "@yunoo/client-runtime/state/design";
import {
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  type DesignApplyInput,
  type DesignApplyResult,
  DesignError,
  type DesignOperation,
  type DesignTarget,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { msg, useMessages } from "gt-react";
import { useState } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { randomUUID } from "~/lib/utils";
import { designEnvironment } from "~/state/design";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";

const isDesignError = Schema.is(DesignError);

/** Waits between two tries at a batch whose answer was lost, in milliseconds. */
export const RETRY_WAITS = [500, 1500, 4000, 8000];
const REBASES = 3;

export type DesignSendOutcome =
  | { readonly type: "saved"; readonly result: DesignApplyResult }
  | { readonly type: "refused"; readonly error: DesignError }
  | { readonly type: "lost" };

/**
 * Sends one batch until the server says what became of it. A lost answer sends the same batch
 * again, which the server applies once. When someone else changed the element meanwhile, `isOnTop`
 * puts this change over theirs. A deletion never goes on top, since it would take away what the
 * person has not seen.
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

/** Runs one piece of work after the other. */
function makeLine() {
  let last = Promise.resolve();
  return (work: () => Promise<void>) => {
    last = last.then(work);
  };
}

interface PendingBatch {
  readonly batchId: string;
  readonly operations: ReadonlyArray<DesignOperation>;
  /** The file's revision that has it, once saved. */
  readonly revision: number | null;
}

const isShown = (batch: PendingBatch, file: DesignFile) =>
  batch.revision !== null && batch.revision <= file.revision;

/** The file as the server has it, with what was just changed here on top. */
export function useDesignFile(environmentId: EnvironmentId, target: DesignTarget) {
  const messages = useMessages();
  const query = useEnvironmentQuery(designEnvironment.file({ environmentId, input: { target } }));
  const apply = useAtomCommand(designEnvironment.apply, { reportFailure: false });
  const [pending, setPending] = useState<ReadonlyArray<PendingBatch>>([]);
  // One batch at a time: the next one is made on the versions this one leaves.
  const [inLine] = useState(makeLine);
  const file = query.data;
  const elements: DesignElements | null =
    file === null
      ? null
      : pending
          .filter((batch) => !isShown(batch, file))
          .reduce<DesignElements>(
            (shown, batch) => withDesignOperations(shown, batch.operations),
            file.elements,
          );

  const applyOnce = async (input: DesignApplyInput): Promise<DesignSendOutcome> => {
    const result = await apply({ environmentId, input });
    if (result._tag === "Success") return { type: "saved", result: result.value };
    if (isAtomCommandOutcomeUnknown(result)) return { type: "lost" };
    const error = squashAtomCommandFailure(result);
    return isDesignError(error) ? { type: "refused", error } : { type: "lost" };
  };

  /** Not `isOnTop`, the change is refused when someone else changed one of its elements meanwhile. */
  const change = (operations: ReadonlyArray<DesignOperation>, isOnTop = true) => {
    const batchId = randomUUID();
    setPending((batches) => [
      ...batches.filter((batch) => file === null || !isShown(batch, file)),
      { batchId, operations, revision: null },
    ]);
    inLine(async () => {
      const outcome = await sendDesignBatch(
        applyOnce,
        { target, batchId, operations },
        (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        isOnTop,
      );
      if (outcome.type === "saved") {
        const { revision } = outcome.result;
        setPending((batches) =>
          batches.map((batch) => (batch.batchId === batchId ? { ...batch, revision } : batch)),
        );
        return;
      }
      setPending((batches) => batches.filter((batch) => batch.batchId !== batchId));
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

  return {
    file,
    elements,
    failure: query.failure,
    error: query.error,
    refresh: query.refresh,
    change,
  };
}
