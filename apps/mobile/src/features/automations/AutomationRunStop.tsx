import { useAtomValue } from "@effect/atom-react";
import { workflowRunShown, workflowWaitsFor } from "@yunoo/client-runtime/workflows";
import type { EnvironmentId, WorkflowRunDetail } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";

import { Button } from "../../components/ui/Button";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAskStop, useNotDoneAlert } from "./automationRunAsk";

/** Stops a run that is at work or waits, once asked. */
export function StopRun(props: {
  readonly environmentId: EnvironmentId;
  readonly run: WorkflowRunDetail["run"];
  /** The machine does not answer: nothing can be sent to it. */
  readonly isAway: boolean;
  /** The server took it, for a run that had already ended too. */
  readonly onStopped: () => void;
  /** Reads the run again. */
  readonly onRefresh: () => void;
}) {
  const gt = useGT();
  const { environmentId, run } = props;
  const mayStop = useAtomValue(serverEnvironment.cancelWorkflowRun.permissionAtom(environmentId));
  const stop = useAtomCommand(serverEnvironment.cancelWorkflowRun, { reportFailure: false });
  const askStop = useAskStop();
  const notDone = useNotDoneAlert();
  const [busy, setBusy] = useState(false);
  // Taken in the handler itself: a second tap can land before the button shows it.
  const acting = useRef(false);
  const away = workflowWaitsFor(run);
  const stopNow = async () => {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    const sure = await askStop(
      away !== null
        ? gt`Its bot may still be at work on ${{ machine: away.machine }}, which is off.`
        : run.status === "paused"
          ? null
          : gt`What it is doing now may be done all the same.`,
    );
    if (sure) {
      const result = await stop({ environmentId, input: workflowRunShown(run) });
      props.onRefresh();
      if (result._tag === "Success") props.onStopped();
      notDone("stop", result);
    }
    acting.current = false;
    setBusy(false);
  };
  return (
    <Button
      tone="danger"
      label={gt`Stop this run`}
      disabled={props.isAway || !mayStop}
      loading={busy}
      onPress={() => void stopNow()}
    />
  );
}
