import { useAtomValue } from "@effect/atom-react";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  AutomationGraphError,
  type Automation,
  type AutomationChanged,
  type AutomationPublishLoss,
  AutomationRpcError,
  type AutomationSummary,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { automationEnvironment, readAutomationList } from "../../state/automations";
import { ENVIRONMENT_REQUEST_INTERRUPTED, useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { useHeldText } from "./automationText";

const isGraphError = Schema.is(AutomationGraphError);
/** The server answered no. After anything else, a write may have been done. */
const isRefusal = Schema.is(AutomationRpcError);

/**
 * What the list said of an automation, with what turning it on or off changed. The server answers
 * with the automation alone: how its last run went and when it runs next are the list's to say.
 */
const switched = (
  // A time it missed is past once it is paused or turned on.
  { missedWhileOff: _missed, ...listed }: AutomationSummary,
  answer: AutomationChanged,
): AutomationSummary => {
  const about = { enabled: answer.enabled, updatedAt: answer.updatedAt };
  if (!answer.enabled) {
    // Paused while it makes those it kept, it keeps the rest, and a person paused it. It no longer
    // watches either, which is not something wrong with it.
    const { watching: _watching, ...others } = listed;
    return { ...others, pausedByPerson: true, ...about };
  }
  // Turned on, those it kept are on their way or dropped: the next list says what is left.
  const { heldStarts: _starts, heldFull: _full, pausedByPerson: _by, ...others } = listed;
  return { ...others, ...about };
};

/** The same once its draft was published again as it is: it can start. */
const publishedAgain = (
  listed: AutomationSummary,
  answer: Automation,
  loss: AutomationPublishLoss | undefined,
): AutomationSummary => {
  const {
    cannotStart: _why,
    publishGivesUp: givesUp,
    publishKeepsHeld: keepsHeld,
    heldStarts,
    missedWhileOff: _missed,
    ...others
  } = listed;
  // With some dropped, how many are left is the next list's to say.
  const isStale = loss === undefined ? givesUp === true && keepsHeld !== true : loss.starts > 0;
  return {
    ...others,
    ...(heldStarts === undefined || isStale ? {} : { heldStarts }),
    enabled: answer.enabled,
    publishedVersion: answer.publishedVersion,
    updatedAt: answer.updatedAt,
  };
};

/**
 * Pauses an automation or turns it back on. It looks at what the server has now before it writes:
 * another device may have done it already, or starts may wait that this screen did not know of.
 */
export function useAutomationSwitch(props: {
  readonly environmentId: EnvironmentId;
  /** As the list on screen has it. */
  readonly automation: AutomationSummary;
}) {
  const { automation, environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const heldText = useHeldText();
  const listed = useEnvironmentQuery(automationEnvironment.list({ environmentId, input: {} }));
  const mayWrite = useAtomValue(automationEnvironment.setEnabled.permissionAtom(environmentId));
  const read = useAtomCommand(readAutomationList, { reportFailure: false });
  const setEnabled = useAtomCommand(automationEnvironment.setEnabled, { reportFailure: false });
  /** The position asked for, while the server has not answered. */
  const [asked, setAsked] = useState<boolean | null>(null);
  /** What the server answered, until a list as new says it. */
  const [answered, setAnswered] = useState<AutomationSummary | null>(null);
  // Taken in the handler itself: a second tap can land before the switch shows it.
  const acting = useRef(false);

  const chooseHeld = (summary: AutomationSummary) =>
    new Promise<"start" | "drop" | null>((resolve) =>
      Dialog.alert(
        automation.name,
        heldText(summary),
        [
          // Android fills the last one; iOS puts the way out at the bottom by its style.
          { text: gt`Cancel`, style: "cancel", onPress: () => resolve(null) },
          { text: gt`Turn it on without them`, onPress: () => resolve("drop") },
          { text: gt`Turn it on and start them`, onPress: () => resolve("start") },
        ],
        { cancelable: true, onDismiss: () => resolve(null) },
      ),
    );

  const couldNot = (enabled: boolean) =>
    enabled ? gt`It could not be turned on` : gt`It could not be paused`;
  const refusedFor = ({ problems }: AutomationGraphError) => {
    const refusal = problems.find(({ code }) => code === "taskRefused");
    return refusal?.detail === "past"
      ? gt`The time it was to run has passed. Choose one to come.`
      : refusal?.detail === "access"
        ? gt`Your organization does not allow the access this scheduled task has.`
        : gt`It cannot run like this yet.`;
  };
  const failed = (
    enabled: boolean,
    result: AtomCommandResult<unknown, unknown>,
    isSent: boolean,
  ) => {
    const failure = result._tag === "Failure" ? squashAtomCommandFailure(result) : null;
    const isRefused = isRefusal(failure);
    Dialog.alert(
      // Sent and never answered, it may have been done: the list says so once it is read again.
      isSent && !isRefused ? automation.name : couldNot(enabled),
      isGraphError(failure)
        ? refusedFor(failure)
        : failure instanceof Error &&
            !(result._tag === "Failure" && isAtomCommandInterrupted(result))
          ? failure.message
          : m(ENVIRONMENT_REQUEST_INTERRUPTED),
    );
  };

  /** The automation as the server has it now; null, once said why, when nothing is to be written. */
  const readNow = async (enabled: boolean): Promise<AutomationSummary | null> => {
    const list = await read({ environmentId, input: {} });
    if (list._tag === "Failure") {
      failed(enabled, list, false);
      return null;
    }
    const now = list.value.automations.find((each) => each.id === automation.id);
    if (now === undefined) {
      Dialog.alert(couldNot(enabled), gt`This automation was deleted.`);
      return null;
    }
    if (now.enabled !== enabled) return now;
    setAnswered(now);
    return null;
  };

  const switchTo = async (enabled: boolean) => {
    let now = await readNow(enabled);
    if (now === null) return;
    let held: "start" | "drop" | null = null;
    // Asked again when more came while the question was up: the answer was for those it told of.
    let told = enabled ? 0 : Number.POSITIVE_INFINITY;
    while ((now.heldStarts ?? 0) > told) {
      told = now.heldStarts ?? 0;
      held = await chooseHeld(now);
      if (held === null) return;
      // Turned on elsewhere while the question was up, its starts are on their way: none is dropped.
      now = await readNow(enabled);
      if (now === null) return;
    }
    const result = await setEnabled({
      environmentId,
      input: { id: automation.id, enabled, ...(held === null ? {} : { held }) },
    });
    if (result._tag === "Failure") return failed(enabled, result, true);
    setAnswered(switched(now, result.value));
  };

  return {
    /** The automation as last heard: from the list, or from the server's answer when it is newer. */
    current: answered !== null && answered.updatedAt > automation.updatedAt ? answered : automation,
    asked,
    mayWrite,
    /** Another device did it already: what the server has now is shown without waiting. */
    heard: (now: AutomationSummary) => {
      setAnswered(now);
      listed.refresh();
    },
    published: (now: AutomationSummary, answer: Automation, loss?: AutomationPublishLoss) => {
      setAnswered(publishedAgain(now, answer, loss));
      listed.refresh();
    },
    refresh: listed.refresh,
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
