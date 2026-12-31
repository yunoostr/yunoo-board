import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import type { SentComments } from "@yunoo/client-runtime/state/design-comments";
import { EnvironmentRpcUnavailableError } from "@yunoo/client-runtime/rpc";
import {
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import type { EnvironmentId } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { useStableCallback } from "~/hooks/useStableCallback";
import { m } from "~/i18n/messages";
import { useEnvironment } from "~/state/environments";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";

import { endSending, startSending } from "./commentStore";

const isUnavailable = Schema.is(EnvironmentRpcUnavailableError);

/** On their way from this window. The panel can be closed and opened again meanwhile. */
const inFlight = new Set<string>();

/**
 * Sends the comments of a file. `sending` is what was sent and not answered yet, by this window or
 * before it was opened: it goes again each time the server is there, as the same command.
 */
export function useCommentSending(
  environmentId: EnvironmentId,
  fileKey: string,
  sending: SentComments | null,
) {
  const gt = useGT();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const isConnected = useEnvironment(environmentId)?.connection.phase === "connected";
  /** The command that got no answer. */
  const [unanswered, setUnanswered] = useState<string | null>(null);

  const deliver = useStableCallback(async (sent: SentComments) => {
    const { commandId, botName, records } = sent;
    if (inFlight.has(commandId)) return;
    inFlight.add(commandId);
    setUnanswered(null);
    const result = await startTurn({
      environmentId: sent.environmentId,
      input: {
        threadId: sent.threadId,
        commandId,
        message: {
          messageId: sent.messageId,
          role: "user",
          text: sent.text,
          attachments: [],
          context: { version: 1, records },
        },
        runtimeMode: sent.runtimeMode,
        interactionMode: sent.interactionMode,
        // Never into the work in progress: that one may change the whole design.
        dispatchMode: "queue",
        resendUntilAnswered: true,
      },
    }).finally(() => inFlight.delete(commandId));
    if (result._tag === "Success") {
      if (!endSending(fileKey, commandId, true)) return;
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title: gt`Comments sent to ${{ name: botName }}`,
        }),
      );
      return;
    }
    const error = squashAtomCommandFailure(result);
    if (
      isAtomCommandOutcomeUnknown(result) ||
      isAtomCommandInterrupted(result) ||
      isUnavailable(error)
    ) {
      setUnanswered(commandId);
      return;
    }
    if (!endSending(fileKey, commandId, false)) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Your comments were not sent`,
        description: thrownErrorMessage(error, m) ?? gt`They are still here. Try again.`,
      }),
    );
  });

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- sends again what the server never answered, whenever it is reached: after a restart of the app or of the server
  useEffect(() => {
    if (sending !== null && isConnected) void deliver(sending);
  }, [deliver, isConnected, sending]);

  return {
    /** Kept first, so nothing is lost or sent twice whatever happens next. */
    send: (next: SentComments) => {
      if (startSending(fileKey, next)) void deliver(next);
    },
    retry: () => {
      if (sending !== null) void deliver(sending);
    },
    isUnanswered: sending !== null && unanswered === sending.commandId,
  };
}
