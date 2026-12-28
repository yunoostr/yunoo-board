import { linkOptions } from "@tanstack/react-router";
import { AUTOMATION_WORKFLOW_PREFIX, isAutomationWorkflow } from "@yunoo/client-runtime/workflows";
import type { EnvironmentId } from "@yunoo/contracts";

/** Where a run is read: with its automation, or with the workflow written in code it is of. */
export const workflowRunLink = (
  environmentId: EnvironmentId,
  run: { readonly runId: string; readonly workflow?: string | undefined },
) =>
  run.workflow !== undefined && isAutomationWorkflow(run.workflow)
    ? linkOptions({
        to: "/automations/$environmentId/$automationId/runs/$runId",
        params: {
          environmentId,
          automationId: run.workflow.slice(AUTOMATION_WORKFLOW_PREFIX.length),
          runId: run.runId,
        },
      })
    : linkOptions({
        to: "/automations/$environmentId/code",
        params: { environmentId },
        search: { run: run.runId },
      });
