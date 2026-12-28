import { Link } from "@tanstack/react-router";
import { isWorkflowAtWork } from "@yunoo/client-runtime/workflows";
import type { EnvironmentId, WorkflowRunDetail } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import { StopRun, useNoAnswerText } from "./AutomationRunActions";

/** Stops a run that cannot go on. */
export function StopStuckRun(props: {
  readonly environmentId: EnvironmentId;
  readonly run: WorkflowRunDetail["run"];
  /** It was stopped, or may be elsewhere by now: it is to be read again. */
  readonly onOver: () => void;
}) {
  const gt = useGT();
  const noAnswer = useNoAnswerText();
  const { environmentId, run } = props;
  const [problem, setProblem] = useState<"failed" | "lost" | "movedOn" | null>(null);
  const [isOver, setIsOver] = useState(false);
  const latest = useRef(run);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a question asked before a change reads the run as it is once answered
  useEffect(() => {
    latest.current = run;
  }, [run]);
  if (isOver) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {problem === null ? null : (
        <p role="alert" className="text-sm text-destructive-foreground">
          {problem === "lost"
            ? noAnswer
            : problem === "movedOn"
              ? // Nothing here shows where it is now, but the button acts on that from here on.
                gt`The run changed meanwhile, so it was not stopped. Stop it again if you still want to.`
              : gt`The run could not be stopped. Try again.`}
        </p>
      )}
      <StopRun
        environmentId={environmentId}
        run={run}
        // Its steps are not read here: one it waits on may be a workflow that goes on by itself.
        isAtWork={isWorkflowAtWork(run, true)}
        latest={latest}
        onOver={(outcome) => {
          setIsOver(outcome === "done");
          setProblem(outcome === "done" ? null : outcome === "paused" ? "movedOn" : outcome);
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
  const read = useEnvironmentQuery(
    serverEnvironment.workflowRun({ environmentId, input: { runId } }),
  );
  const run = read.data?.run;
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
        <StopStuckRun
          environmentId={environmentId}
          run={run}
          onOver={() => {
            read.refresh();
            props.onOver();
          }}
        />
      )}
    </div>
  );
}
