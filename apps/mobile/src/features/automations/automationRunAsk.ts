import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { workflowNotDoneText } from "@yunoo/client-runtime/workflows";
import {
  AutomationRpcError,
  EnvironmentAuthorizationError,
  WorkflowRequestError,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { ENVIRONMENT_REQUEST_INTERRUPTED } from "../../state/query";

/** The server answered no. After anything else, what was asked may have been done. */
const isRefusal = Schema.is(
  Schema.Union([AutomationRpcError, WorkflowRequestError, EnvironmentAuthorizationError]),
);

/** Asks whether to stop a run, after what that loses, if anything. */
export function useAskStop() {
  const gt = useGT();
  return (lost: string | null) =>
    new Promise<boolean>((resolve) =>
      Dialog.alert(
        gt`Stop this run here?`,
        [...(lost === null ? [] : [lost]), gt`A stopped run cannot be resumed.`].join(" "),
        [
          { text: gt`Cancel`, style: "cancel", onPress: () => resolve(false) },
          { text: gt`Stop here`, style: "destructive", onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      ),
    );
}

/** Says why what was asked about a run was not done, or that nothing tells whether it was. */
export function useNotDoneAlert() {
  const gt = useGT();
  const m = useMessages();
  return (asked: "resume" | "stop", result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Success") return;
    const title = asked === "resume" ? gt`The run was not resumed` : gt`The run was not stopped`;
    const error = squashAtomCommandFailure(result);
    const told = workflowNotDoneText(asked, error, m);
    if (told !== null) return Dialog.alert(title, told);
    // Sent and never answered, it may have been done: asked again, it is not done a second time.
    if (isAtomCommandInterrupted(result) || !isRefusal(error)) {
      return Dialog.alert(
        gt`No answer came`,
        `${m(ENVIRONMENT_REQUEST_INTERRUPTED)} ${gt`Look at where the run is before you try again.`}`,
      );
    }
    Dialog.alert(title, error.message);
  };
}
