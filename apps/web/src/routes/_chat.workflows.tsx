import { createFileRoute, Navigate } from "@tanstack/react-router";

import { SidebarInset } from "../components/ui/sidebar";
import { Spinner } from "../components/ui/spinner";
import {
  useWorkflowFilesEnvironmentId,
  useWorkflowsStarting,
} from "../components/workflows/useWorkflowEnvironmentIds";
import {
  readWorkflowsSearch,
  workflowsRedirect,
} from "../components/workflows/workflowsRedirect.logic";

/** Workflows are among the automations: an address of the page they had leads to its place there. */
function WorkflowsRedirect() {
  const search = Route.useSearch();
  const first = useWorkflowFilesEnvironmentId();
  const isStarting = useWorkflowsStarting(null);
  if (search.env === undefined && first === null && isStarting) {
    return (
      <SidebarInset className="flex h-dvh items-center justify-center">
        <Spinner size="lg" tone="muted" />
      </SidebarInset>
    );
  }
  return <Navigate {...workflowsRedirect(search, search.env ?? first)} replace />;
}

export const Route = createFileRoute("/_chat/workflows")({
  validateSearch: readWorkflowsSearch,
  component: WorkflowsRedirect,
});
