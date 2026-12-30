import { EnvironmentRpcUnavailableError } from "@yunoo/client-runtime/rpc";
import { type DesignElements, withDesignOperations } from "@yunoo/client-runtime/state/design";
import {
  type DesignHistoryWay,
  designStep,
  designStepPage,
  takeBackDesignStep,
} from "@yunoo/client-runtime/state/design-history";
import {
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  type DesignApplyInput,
  DesignError,
  type DesignOperation,
  type DesignTarget,
  EnvironmentAuthorizationError,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { msg, useMessages } from "gt-react";
import { useSyncExternalStore } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { releaseThreadUndoShortcut } from "~/hooks/showThreadUndoNotice";
import { designEnvironment } from "~/state/design";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";

import { designOutbox, type DesignSendOutcome, isShown, type PendingBatch } from "./designOutbox";

const isDesignError = Schema.is(DesignError);
const isUnavailable = Schema.is(EnvironmentRpcUnavailableError);
const isNotAllowed = Schema.is(EnvironmentAuthorizationError);

/**
 * The file as the server has it, with what was just changed here on top. `fileKey` names it on this
 * device.
 */
export function useDesignFile(environmentId: EnvironmentId, target: DesignTarget, fileKey: string) {
  const messages = useMessages();
  const query = useEnvironmentQuery(designEnvironment.file({ environmentId, input: { target } }));
  const apply = useAtomCommand(designEnvironment.apply, { reportFailure: false });
  const outbox = designOutbox(fileKey);
  const { history } = outbox;
  const pending = useSyncExternalStore(outbox.subscribe, outbox.pending);
  const canUndo = useSyncExternalStore(history.subscribe, () => history.last("undo") !== null);
  const canRedo = useSyncExternalStore(history.subscribe, () => history.last("redo") !== null);
  const file = query.data;
  const onTop = file === null ? [] : pending.filter((batch) => !isShown(batch, file));
  const elements: DesignElements | null =
    file === null
      ? null
      : onTop.reduce<DesignElements>(
          (shown, batch) => withDesignOperations(shown, batch.operations, batch.restored),
          file.elements,
        );

  const applyOnce = async (input: DesignApplyInput): Promise<DesignSendOutcome> => {
    const result = await apply({ environmentId, input });
    if (result._tag === "Success") return { type: "saved", result: result.value };
    const error = squashAtomCommandFailure(result);
    if (isAtomCommandOutcomeUnknown(result) || isUnavailable(error)) return { type: "lost" };
    if (isDesignError(error)) return { type: "refused", error };
    // Any other failure is an answer too, and sending the same again would not change it.
    const reason = isNotAllowed(error) ? "not-allowed" : "storage";
    return { type: "refused", error: new DesignError({ reason, message: String(error) }) };
  };

  const send = (
    batch: Pick<PendingBatch, "operations" | "restored">,
    isOnTop: boolean,
    onRefused: () => void,
  ) => {
    if (file === null) return;
    // The last thing done is what the undo shortcut takes back, here or in the list of threads.
    releaseThreadUndoShortcut();
    const madeOn = onTop.map(({ key }) => key);
    outbox.send(batch, { target, file, madeOn, apply: applyOnce, isOnTop, onRefused });
  };

  /** Over someone else's change of the same element, it goes on top, unless `isOnTop` is false. */
  const change = (operations: ReadonlyArray<DesignOperation>, isOnTop = true) => {
    if (elements === null) return;
    const entry = history.add(designStep(elements, withDesignOperations(elements, operations)));
    send({ operations, restored: [] }, isOnTop, () => history.drop(entry));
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
    send({ operations, restored }, false, history.turn(way, entry, step));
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
