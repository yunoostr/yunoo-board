import { useAtomValue } from "@effect/atom-react";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  AutomationGraphError,
  type AutomationId,
  type AutomationListResult,
  AutomationRpcError,
  type AutomationSummary,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { automationEnvironment } from "../../state/automations";
import { ENVIRONMENT_REQUEST_INTERRUPTED, useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useHeldText } from "./automationText";

const isGraphError = Schema.is(AutomationGraphError);
/** The server answered no. After anything else, a write may have been done. */
const isRefusal = Schema.is(AutomationRpcError);

/**
 * Pauses an automation or turns it back on. It looks at what the server has now before it writes:
 * another device may have done it already, or starts may wait that this screen did not know of.
 */
export function useAutomationSwitch(props: {
  readonly environmentId: EnvironmentId;
  readonly automation: AutomationSummary;
  /** The list on screen, which goes on after what the server answered here. */
  readonly list: AutomationListResult;
}) {
  const { automation, environmentId, list } = props;
  const gt = useGT();
  const m = useMessages();
  const heldText = useHeldText();
  const listed = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} }));
  const mayWrite = useAtomValue(automationEnvironment.setEnabled.permissionAtom(environmentId));
  const read = useAtomCommand(automationEnvironment.read, { reportFailure: false });
  const setEnabled = useAtomCommand(automationEnvironment.setEnabled, { reportFailure: false });
  /** The position asked for, while the server has not answered. */
  const [asked, setAsked] = useState<boolean | null>(null);
  /** What the server answered, until a newer list says it. */
  const [answered, setAnswered] = useState<{
    readonly summary: AutomationSummary;
    readonly over: AutomationListResult;
  } | null>(null);
  // Taken in the handler itself: a second tap can land before the switch shows it.
  const acting = useRef(false);

  const chooseHeld = (summary: AutomationSummary) =>
    new Promise<"start" | "drop" | null>((resolve) =>
      Dialog.alert(
        automation.name,
        heldText(summary),
        [
          { text: gt`Turn it on and start them`, onPress: () => resolve("start") },
          { text: gt`Turn it on without them`, onPress: () => resolve("drop") },
          { text: gt`Cancel`, style: "cancel", onPress: () => resolve(null) },
        ],
        { cancelable: true, onDismiss: () => resolve(null) },
      ),
    );

  const failed = (
    enabled: boolean,
    result: AtomCommandResult<unknown, unknown>,
    isSent: boolean,
  ) => {
    const failure = result._tag === "Failure" ? squashAtomCommandFailure(result) : null;
    const isRefused = isRefusal(failure);
    Dialog.alert(
      // Sent and never answered, it may have been done: the list says so once it is read again.
      isSent && !isRefused
        ? automation.name
        : enabled
          ? gt`It could not be turned on`
          : gt`It could not be paused`,
      isGraphError(failure)
        ? gt`It cannot run like this yet.`
        : failure instanceof Error &&
            !(result._tag === "Failure" && isAtomCommandInterrupted(result))
          ? failure.message
          : m(ENVIRONMENT_REQUEST_INTERRUPTED),
    );
  };

  const switchTo = async (enabled: boolean) => {
    const target = { environmentId, input: { id: automation.id as AutomationId } };
    const now = await read(target);
    if (now._tag === "Failure") return failed(enabled, now, false);
    if (now.value.enabled === enabled) {
      return setAnswered({ summary: now.value, over: list });
    }
    let held: "start" | "drop" | null = null;
    if (enabled && (now.value.heldStarts ?? 0) > 0) {
      held = await chooseHeld(now.value);
      if (held === null) return;
    }
    const result = await setEnabled({
      environmentId,
      input: { ...target.input, enabled, ...(held === null ? {} : { held }) },
    });
    if (result._tag === "Failure") return failed(enabled, result, true);
    setAnswered({ summary: result.value, over: list });
  };

  return {
    /** The automation as last heard: from the list, or from the server's answer when it is newer. */
    current: answered !== null && answered.over === list ? answered.summary : automation,
    asked,
    mayWrite,
    toggle: async (enabled: boolean) => {
      if (acting.current) return;
      acting.current = true;
      setAsked(enabled);
      await switchTo(enabled);
      acting.current = false;
      setAsked(null);
      listed.refresh();
    },
  };
}
