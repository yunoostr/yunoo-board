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
  const redirect = workflowsRedirect(search, search.env ?? first);
  return redirect.to === "code" ? (
    <Navigate
      to="/automations/$environmentId/code"
      params={{ environmentId: redirect.environmentId }}
      search={redirect.search}
      replace
    />
  ) : (
    <Navigate to={redirect.to} replace />
  );
}

export const Route = createFileRoute("/_chat/workflows")({
  validateSearch: readWorkflowsSearch,
  component: WorkflowsRedirect,
});
