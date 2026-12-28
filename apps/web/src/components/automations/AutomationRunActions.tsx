import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  hasWorkflowPausedSince,
  isMachineInDoubt,
  isWorkflowMovedOn,
  isWorkflowRefusal,
  type WorkflowPauseNote,
  workflowResumeInput,
  workflowRunShown,
  workflowWaitsFor,
} from "@yunoo/client-runtime/workflows";
import {
  type EnvironmentId,
  type WorkflowRunDetail,
  type WorkflowStepFailure,
} from "@yunoo/contracts";
import { useGT } from "gt-react";
import { SquareIcon } from "lucide-react";
import { type RefObject, useEffect, useEffectEvent, useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { servicePresentation } from "./automationStepText";
import { connectionSettings, type ServiceConnection } from "./serviceConnection";

export function useServiceName(failure: WorkflowStepFailure | undefined) {
  const gt = useGT();
  // For a bot's start that got no answer, it is the machine that may have done the step.
  if (failure?.name !== undefined && isMachineInDoubt(failure)) return failure.name;
  return servicePresentation(failure?.service ?? "").providerName || gt`The service`;
}

/**
 * What came of asking the server about a run: done, refused, too late for that pause, or nobody
 * knows, when no answer came.
 */
export type Outcome = "done" | "failed" | "movedOn" | "lost";
export const outcomeOf = (result: AtomCommandResult<unknown, unknown>): Outcome => {
  if (result._tag === "Success") return "done";
  const error = squashAtomCommandFailure(result);
  if (isWorkflowMovedOn(error)) return "movedOn";
  return isAtomCommandInterrupted(result) || !isWorkflowRefusal(error) ? "lost" : "failed";
};

/** Said when no answer came to what was asked of a run: it may have been done. */
export const useNoAnswerText = () => {
  const gt = useGT();
  return gt`No answer came. Look at where the run is before you try again.`;
};

/** What to do about a run that stopped on a failed step: what fixes it, resume it, or stop it. */
export function RunActions(props: {
  readonly environmentId: EnvironmentId;
  readonly run: WorkflowRunDetail["run"];
  readonly failure: WorkflowStepFailure | undefined;
  readonly note: WorkflowPauseNote | null;
  readonly connection: ServiceConnection;
  /** Resumes with what the person corrected; `kept` when it was not taken. Null for a plain resume. */
  readonly fix: (() => Promise<Outcome | "kept">) | null;
  /** What the step is about is being changed: it is not known yet. */
  readonly isChoosing: boolean;
  /** What stopping the run here loses, as a sentence; null when nothing is. */
  readonly lost: string | null;
  readonly onResumed: () => void;
  /** The run was no longer at the pause shown here, so the server did nothing. */
  readonly onMovedOn: (asked: "resume" | "stop") => void;
}) {
  const gt = useGT();
  const { connection, environmentId, failure, run } = props;
  const service = useServiceName(failure);
  const mayResume = useAtomValue(serverEnvironment.resumeWorkflowRun.permissionAtom(environmentId));
  const mayStop = useAtomValue(serverEnvironment.cancelWorkflowRun.permissionAtom(environmentId));
  const resume = useAtomCommand(serverEnvironment.resumeWorkflowRun, { reportFailure: false });
  const stop = useAtomCommand(serverEnvironment.cancelWorkflowRun, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<"resume" | "stop" | "lost" | null>(null);
  const noAnswer = useNoAnswerText();
  const input = workflowRunShown(run);

  const resumeHere = async (isStepDone: boolean) => {
    setBusy(true);
    setProblem(null);
    const outcome =
      props.fix !== null && !isStepDone
        ? await props.fix()
        : outcomeOf(
            await resume({
              environmentId,
              input: workflowResumeInput(run, props.note, isStepDone),
            }),
          );
    setBusy(false);
    if (outcome === "done") props.onResumed();
    else if (outcome === "movedOn") props.onMovedOn("resume");
    else if (outcome !== "kept") setProblem(outcome === "lost" ? "lost" : "resume");
  };
  const stopHere = async () => {
    // Busy while the question is up, so a second click asks nothing more.
    setBusy(true);
    setProblem(null);
    const sure =
      props.lost === null ||
      (await (requestConfirmDialog(
        gt`Stop this run here? ${{ lost: props.lost }} A stopped run cannot be resumed.`,
        { variant: "destructive", confirmLabel: gt`Stop here` },
      ) ?? Promise.resolve(false)));
    const outcome = sure ? outcomeOf(await stop({ environmentId, input })) : null;
    setBusy(false);
    if (outcome === "movedOn") props.onMovedOn("stop");
    else if (outcome === "failed") setProblem("stop");
    else if (outcome === "lost") setProblem("lost");
  };

  const lostAccount = failure?.code === "disconnected" && connection !== "connected";
  const connects = lostAccount || failure?.code === "notConnected";
  // While its account is known to be lost, trying the step again would only fail again.
  const resumes = !lostAccount || connection === "unknown";
  const choices = props.note?.choices ?? null;
  const cannotResume = busy || props.isChoosing || !mayResume || run.retired;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {connects ? (
          <Button render={<Link {...connectionSettings(environmentId, failure?.service)} />}>
            {lostAccount ? gt`Reconnect ${{ service }}` : gt`Connect an app`}
          </Button>
        ) : null}
        {choices === null ? null : (
          <Button variant="outline" disabled={cannotResume} onClick={() => void resumeHere(true)}>
            {choices.done}
          </Button>
        )}
        {resumes ? (
          <Button
            variant={connects || choices !== null ? "outline" : "default"}
            disabled={cannotResume}
            onClick={() => void resumeHere(false)}
          >
            {choices?.again ?? gt`Resume at this step`}
          </Button>
        ) : null}
        <Button variant="ghost" disabled={busy || !mayStop} onClick={() => void stopHere()}>
          {gt`Stop here`}
        </Button>
      </div>
      {resumes && run.retired ? (
        <p className="text-sm text-muted-foreground">
          {gt`This run cannot be resumed: the version of the automation it follows is not loaded.`}
        </p>
      ) : null}
      {problem === null ? null : (
        <p role="alert" className="text-sm text-destructive-foreground">
          {problem === "lost"
            ? noAnswer
            : problem === "resume"
              ? gt`The run could not be resumed. Try again.`
              : gt`The run could not be stopped. Try again.`}
        </p>
      )}
    </div>
  );
}

/** Resumes a run that stopped with none of its steps failed: there is nothing to correct first. */
export function ResumeRun(props: {
  readonly environmentId: EnvironmentId;
  readonly run: WorkflowRunDetail["run"];
  /** It is pressed: what comes of it is not known yet. */
  readonly onAsk: () => void;
  readonly onOver: (outcome: Outcome) => void;
}) {
  const gt = useGT();
  const { environmentId, run } = props;
  const mayResume = useAtomValue(serverEnvironment.resumeWorkflowRun.permissionAtom(environmentId));
  const resume = useAtomCommand(serverEnvironment.resumeWorkflowRun, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    props.onAsk();
    const outcome = outcomeOf(
      await resume({ environmentId, input: workflowResumeInput(run, null, false) }),
    );
    setBusy(false);
    props.onOver(outcome);
  };
  return (
    <Button
      size="xs"
      variant="outline"
      disabled={busy || !mayResume || run.retired}
      onClick={() => void send()}
    >
      {gt`Resume`}
    </Button>
  );
}

/** The run as it is by the time a question about it is answered. */
type LatestRun = RefObject<WorkflowRunDetail["run"]>;

/** Stops a run that is at work or waits, once asked. */
export function StopRun(props: {
  readonly environmentId: EnvironmentId;
  readonly run: WorkflowRunDetail["run"];
  /** Something of the run is at work now. */
  readonly isAtWork: boolean;
  readonly latest: LatestRun;
  /** The question is answered yes: what comes of it is not known yet. */
  readonly onAsk?: () => void;
  /** `paused`: the run paused while the question was up, so it was not stopped. */
  readonly onOver: (outcome: Outcome | "paused") => void;
}) {
  const gt = useGT();
  const { environmentId, isAtWork, latest, run } = props;
  const mayStop = useAtomValue(serverEnvironment.cancelWorkflowRun.permissionAtom(environmentId));
  const stop = useAtomCommand(serverEnvironment.cancelWorkflowRun, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const away = workflowWaitsFor(run);
  const ask = async () => {
    // Busy while the question is up, so a second click asks nothing more.
    setBusy(true);
    const sure = await (requestConfirmDialog(
      away !== null
        ? gt`Stop this run now? Its bot may still be at work on ${{ machine: away.machine }}, which is off. A stopped run cannot be resumed.`
        : isAtWork
          ? gt`Stop this run now? What it is doing now may be done all the same. A stopped run cannot be resumed.`
          : gt`Stop this run now? A stopped run cannot be resumed.`,
      { variant: "destructive", confirmLabel: gt`Stop here` },
    ) ?? Promise.resolve(false));
    if (sure) props.onAsk?.();
    const outcome = !sure
      ? null
      : hasWorkflowPausedSince(run, latest.current)
        ? "paused"
        : outcomeOf(await stop({ environmentId, input: workflowRunShown(run) }));
    setBusy(false);
    if (outcome !== null) props.onOver(outcome);
  };
  return (
    <Button
      size="xs"
      variant="ghost-destructive"
      className="ms-auto"
      disabled={busy || !mayStop}
      onClick={() => void ask()}
    >
      <SquareIcon aria-hidden className="size-2.5 fill-current" />
      {gt`Stop`}
    </Button>
  );
}

/**
 * Asks again whether to stop a run that went on while the question was up, about what it does now.
 * Shown once its state now is known.
 */
export function StopAgain(props: {
  readonly environmentId: EnvironmentId;
  readonly run: WorkflowRunDetail["run"];
  readonly failure: WorkflowStepFailure | undefined;
  /** Something of the run is at work now. */
  readonly isAtWork: boolean;
  readonly latest: LatestRun;
  /** The question is over: the run is stopped, left alone, moved on once more, or not stopped. */
  readonly onOver: (outcome: Outcome | "kept") => void;
}) {
  const gt = useGT();
  const { environmentId, failure, isAtWork, latest, run } = props;
  const service = useServiceName(failure);
  const away = workflowWaitsFor(run);
  const stop = useAtomCommand(serverEnvironment.cancelWorkflowRun, { reportFailure: false });
  const isPaused = run.status === "paused";
  const ask = useEffectEvent(async () => {
    const now = isPaused
      ? failure?.unsure === true
        ? gt`It has stopped again, and ${{ service }} may have done this step already.`
        : gt`It has stopped again.`
      : away !== null
        ? gt`Its bot may still be at work on ${{ machine: away.machine }}, which is off.`
        : isAtWork
          ? gt`It is at work, and what it is doing now may be done all the same.`
          : null;
    const sure = await (requestConfirmDialog(
      now === null
        ? gt`Stop this run now? It went on while you were answering, so it was not stopped. A stopped run cannot be resumed.`
        : gt`Stop this run now? It went on while you were answering, so it was not stopped. ${{ now }} A stopped run cannot be resumed.`,
      { variant: "destructive", confirmLabel: gt`Stop here` },
    ) ?? Promise.resolve(false));
    if (!sure) return props.onOver("kept");
    if (hasWorkflowPausedSince(run, latest.current)) return props.onOver("movedOn");
    props.onOver(outcomeOf(await stop({ environmentId, input: workflowRunShown(run) })));
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the question comes by itself, once
  useEffect(() => {
    void ask();
  }, []);
  return null;
}
