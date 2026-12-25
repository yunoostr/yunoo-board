import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import type { EnvironmentId, WorkflowRunDetail, WorkflowStepFailure } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { servicePresentation } from "./automationStepText";
import { connectionSettings, type ServiceConnection } from "./serviceConnection";

export function useServiceName(failure: WorkflowStepFailure | undefined) {
  const gt = useGT();
  return servicePresentation(failure?.service ?? "").providerName || gt`The service`;
}

/** What to do about a run that stopped on a failed step: what fixes it, resume it, or stop it. */
export function RunActions(props: {
  readonly environmentId: EnvironmentId;
  readonly run: WorkflowRunDetail["run"];
  readonly failure: WorkflowStepFailure | undefined;
  readonly connection: ServiceConnection;
  /** What stopping the run here loses, as a sentence; null when nothing is. */
  readonly lost: string | null;
  readonly onResumed: () => void;
}) {
  const gt = useGT();
  const { connection, environmentId, failure, run } = props;
  const service = useServiceName(failure);
  const mayResume = useAtomValue(serverEnvironment.resumeWorkflowRun.permissionAtom(environmentId));
  const mayStop = useAtomValue(serverEnvironment.cancelWorkflowRun.permissionAtom(environmentId));
  const resume = useAtomCommand(serverEnvironment.resumeWorkflowRun, { reportFailure: false });
  const stop = useAtomCommand(serverEnvironment.cancelWorkflowRun, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<"resume" | "stop" | null>(null);
  const input = { runId: run.runId, pausedAt: run.updatedAt };

  const resumeHere = async () => {
    setBusy(true);
    setProblem(null);
    const result = await resume({ environmentId, input });
    setBusy(false);
    if (result._tag === "Success") props.onResumed();
    else setProblem("resume");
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
    const result = sure ? await stop({ environmentId, input }) : null;
    setBusy(false);
    if (result !== null && result._tag !== "Success") setProblem("stop");
  };

  const lostAccount = failure?.code === "disconnected" && connection !== "connected";
  const connects = lostAccount || failure?.code === "notConnected";
  // While its account is known to be lost, trying the step again would only fail again.
  const resumes = !lostAccount || connection === "unknown";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {connects ? (
          <Button render={<Link {...connectionSettings(environmentId, failure?.service)} />}>
            {lostAccount ? gt`Reconnect ${{ service }}` : gt`Connect an app`}
          </Button>
        ) : null}
        {resumes ? (
          <Button
            variant={connects ? "outline" : "default"}
            disabled={busy || !mayResume || run.retired}
            onClick={() => void resumeHere()}
          >
            {gt`Resume at this step`}
          </Button>
        ) : null}
        <Button variant="ghost" disabled={busy || !mayStop} onClick={() => void stopHere()}>
          {gt`Stop here`}
        </Button>
      </div>
      {problem === null ? null : (
        <p role="alert" className="text-sm text-destructive-foreground">
          {problem === "resume"
            ? gt`The run could not be resumed. Try again.`
            : gt`The run could not be stopped. Try again.`}
        </p>
      )}
    </div>
  );
}
