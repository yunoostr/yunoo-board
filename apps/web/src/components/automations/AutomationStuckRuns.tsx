import { Link } from "@tanstack/react-router";
import type { EnvironmentId, WorkflowRunDetail } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import { StopRun } from "./AutomationRunActions";

/** Stops a run that cannot go on. */
export function StopStuckRun(props: {
  readonly environmentId: EnvironmentId;
  readonly run: WorkflowRunDetail["run"];
  /** It was stopped, or had ended by then. */
  readonly onOver: () => void;
}) {
  const gt = useGT();
  const [state, setState] = useState<"stuck" | "notStopped" | "over">("stuck");
  if (state === "over") return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {state === "stuck" ? null : (
        <p role="alert" className="text-sm text-destructive-foreground">
          {gt`The run could not be stopped. Try again.`}
        </p>
      )}
      <StopRun
        environmentId={props.environmentId}
        run={props.run}
        onOver={(outcome) => {
          setState(outcome === "failed" ? "notStopped" : "over");
          if (outcome !== "failed") props.onOver();
        }}
      />
    </div>
  );
}

/** At the top of an automation: what its stuck runs do, and the way to be rid of the first one. */
export function AutomationStuckRuns(props: {
  readonly environmentId: EnvironmentId;
  readonly automationId: string;
  readonly runId: string;
  readonly text: string;
  readonly onOver: () => void;
}) {
  const { automationId, environmentId, runId } = props;
  const run = useEnvironmentQuery(
    serverEnvironment.workflowRun({ environmentId, input: { runId } }),
  ).data?.run;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-6 py-2 text-sm"
    >
      <span className="min-w-0 flex-1 basis-64 text-warning-foreground">{props.text}</span>
      <Button
        size="xs"
        variant="outline"
        render={
          <Link
            to="/automations/$environmentId/$automationId/runs/$runId"
            params={{ environmentId, automationId, runId }}
          />
        }
      >
        <T>See the run</T>
      </Button>
      {run === undefined || run.endedAt !== null ? null : (
        <StopStuckRun environmentId={environmentId} run={run} onOver={props.onOver} />
      )}
    </div>
  );
}
