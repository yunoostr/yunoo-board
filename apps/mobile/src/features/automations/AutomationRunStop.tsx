import { useAtomValue } from "@effect/atom-react";
import {
  workflowResumeInput,
  hasWorkflowPausedSince,
  workflowMovedOnText,
  workflowRunShown,
  workflowWaitsFor,
} from "@yunoo/client-runtime/workflows";
import type { EnvironmentId, WorkflowRunDetail } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react-native";
import { type RefObject, useRef, useState } from "react";

import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAskStop, useNotDoneAlert } from "./automationRunAsk";

/** Resumes a run that stopped with none of its steps failed: there is nothing to correct first. */
export function ResumeRun(props: {
  readonly environmentId: EnvironmentId;
  readonly run: WorkflowRunDetail["run"];
  /** The machine does not answer: nothing can be sent to it. */
  readonly isAway: boolean;
  /** Reads the run again. */
  readonly onRefresh: () => void;
}) {
  const gt = useGT();
  const { environmentId, run } = props;
  const mayResume = useAtomValue(serverEnvironment.resumeWorkflowRun.permissionAtom(environmentId));
  const resume = useAtomCommand(serverEnvironment.resumeWorkflowRun, { reportFailure: false });
  const notDone = useNotDoneAlert();
  const [busy, setBusy] = useState(false);
  // Taken in the handler itself: a second tap can land before the button shows it.
  const acting = useRef(false);
  const send = async () => {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    const result = await resume({ environmentId, input: workflowResumeInput(run, null, false) });
    props.onRefresh();
    notDone("resume", result);
    acting.current = false;
    setBusy(false);
  };
  return (
    <Button
      tone="primary"
      label={gt`Resume`}
      disabled={props.isAway || !mayResume || run.retired}
      loading={busy}
      onPress={() => void send()}
    />
  );
}

/** Stops a run that is at work or waits, once asked. */
export function StopRun(props: {
  readonly environmentId: EnvironmentId;
  readonly run: WorkflowRunDetail["run"];
  /** Something of the run is at work now. */
  readonly isAtWork: boolean;
  /** The run as it is by the time the question is answered. */
  readonly latest: RefObject<WorkflowRunDetail["run"]>;
  /** The machine does not answer: nothing can be sent to it. */
  readonly isAway: boolean;
  /** The server took it, for a run that had already ended too. */
  readonly onStopped: () => void;
  /** Reads the run again. */
  readonly onRefresh: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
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
        : props.isAtWork
          ? gt`What it is doing now may be done all the same.`
          : null,
    );
    if (sure && hasWorkflowPausedSince(run, props.latest.current)) {
      props.onRefresh();
      Dialog.alert(gt`The run was not stopped`, workflowMovedOnText("stop", m));
    } else if (sure) {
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
