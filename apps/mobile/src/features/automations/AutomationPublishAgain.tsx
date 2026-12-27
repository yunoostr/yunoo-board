import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  type Automation,
  AutomationConflictError,
  AutomationGraphError,
  AutomationId,
  AutomationNotFoundError,
  AutomationRpcError,
  type AutomationSummary,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";

import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import {
  automationDetail,
  automationEnvironment,
  readAutomationList,
} from "../../state/automations";
import { ENVIRONMENT_REQUEST_INTERRUPTED, useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { sameGraph } from "./automationForReal.logic";
import { useStepBots, useStepName } from "./automationStepText";
import { useTriggerText } from "./automationTriggerText";

const isConflict = Schema.is(AutomationConflictError);
const isGraphError = Schema.is(AutomationGraphError);
const isDeleted = Schema.is(AutomationNotFoundError);
/** The server answered no. After anything else, it may have been published. */
const isRefusal = Schema.is(AutomationRpcError);

/**
 * Publishes an automation again as it is, for one the server cannot start any more. What it says
 * will run is what the server has now, and only that is published.
 */
export function AutomationPublishAgain(props: {
  readonly environmentId: EnvironmentId;
  readonly automation: AutomationSummary;
  readonly isAway: boolean;
  /** The list has something else to say of it by now: it was published, changed or paused. */
  readonly onHeard: (now: AutomationSummary) => void;
  readonly onPublished: (now: AutomationSummary, answer: Automation) => void;
  /** Whether it was published is not known: only the list can tell. */
  readonly onUnsure: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { automation, environmentId } = props;
  const id = AutomationId.make(automation.id);
  const mayPublish = useAtomValue(automationEnvironment.publish.permissionAtom(environmentId));
  const readList = useAtomCommand(readAutomationList, { reportFailure: false });
  const read = useAtomCommand(automationEnvironment.read, { reportFailure: false });
  const publish = useAtomCommand(automationEnvironment.publish, { reportFailure: false });
  const detail = useEnvironmentQuery(automationDetail({ environmentId, input: { id } }));
  const triggerText = useTriggerText(environmentId, detail.data?.services);
  const stepName = useStepName(useStepBots(environmentId));
  const [isBusy, setIsBusy] = useState(false);
  // Taken in the handler itself: a second tap can land before the button shows it.
  const acting = useRef(false);

  const notPublished = (why: string) => Dialog.alert(gt`It was not published`, why);
  const confirmed = (now: AutomationSummary, { draft }: Automation) => {
    const { line, name } = triggerText(draft.graph.trigger);
    const lines = [
      gt`This is what will run:`,
      `• ${[name, line].filter((text) => text !== "").join(", ")}`,
      ...draft.graph.steps.map((step) => `• ${stepName(step)}`),
      ...(now.publishGivesUp !== true
        ? []
        : [
            "",
            now.publishKeepsHeld === true
              ? gt`Of what came in meanwhile, only the starts already waiting can still go.`
              : gt`What came in meanwhile will start nothing.`,
          ]),
      ...(now.enabled ? [] : ["", gt`It stays paused.`]),
    ];
    return new Promise<boolean>((resolve) =>
      Dialog.alert(
        gt`Publish it again?`,
        lines.join("\n"),
        [
          { text: gt`Cancel`, style: "cancel", onPress: () => resolve(false) },
          { text: gt`Publish`, onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      ),
    );
  };

  const publishOnce = async () => {
    // The draft first, then what publishing it gives up: changed in between, it is refused below.
    const one = await read({ environmentId, input: { id } });
    const list = await readList({ environmentId, input: {} });
    if (one._tag === "Failure" || list._tag === "Failure") {
      const failure = one._tag === "Failure" ? squashAtomCommandFailure(one) : null;
      return notPublished(
        isDeleted(failure) ? gt`This automation was deleted.` : m(ENVIRONMENT_REQUEST_INTERRUPTED),
      );
    }
    const now = list.value.automations.find((each) => each.id === id);
    if (now === undefined) return notPublished(gt`This automation was deleted.`);
    if (now.cannotStart !== "publish") return props.onHeard(now);
    const { draft, published, publishedVersion } = one.value;
    if (published !== null && !sameGraph(published, draft.graph)) {
      return notPublished(
        gt`Its draft holds changes that do not run yet. Publish it on a computer, where you can see them.`,
      );
    }
    if (!(await confirmed(now, one.value))) return;
    const result = await publish({
      environmentId,
      input: { id, baseVersion: publishedVersion, revision: draft.revision },
    });
    if (result._tag === "Success") return props.onPublished(now, result.value);
    const failure = squashAtomCommandFailure(result);
    props.onUnsure();
    if (!isRefusal(failure)) {
      // Sent and never answered: tapped again, it first reads whether it still has to be done.
      return Dialog.alert(automation.name, m(ENVIRONMENT_REQUEST_INTERRUPTED));
    }
    notPublished(
      isConflict(failure)
        ? gt`It was changed or published meanwhile. Look at it again first.`
        : isGraphError(failure)
          ? gt`It cannot run like this yet.`
          : failure.message,
    );
  };

  return (
    <Button
      size="compact"
      label={gt`Publish`}
      loading={isBusy}
      disabled={isBusy || props.isAway || !mayPublish}
      onPress={() => {
        if (acting.current) return;
        acting.current = true;
        setIsBusy(true);
        void publishOnce().finally(() => {
          acting.current = false;
          setIsBusy(false);
        });
      }}
    />
  );
}
