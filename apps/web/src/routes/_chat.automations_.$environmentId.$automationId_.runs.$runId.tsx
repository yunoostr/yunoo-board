import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { EnvironmentId } from "@yunoo/contracts";

import { AutomationRunPage } from "../components/automations/AutomationRunPage";
import { readHistorySearch } from "../components/automations/automationRun.logic";

function AutomationRunRoute() {
  const { environmentId, automationId, runId } = Route.useParams();
  const { history } = Route.useSearch();
  const navigate = useNavigate();
  return (
    <AutomationRunPage
      environmentId={EnvironmentId.make(environmentId)}
      automationId={automationId}
      runId={runId}
      showHistory={history === true}
      onHistory={(open) =>
        void navigate({
          to: "/automations/$environmentId/$automationId/runs/$runId",
          params: { environmentId, automationId, runId },
          search: open ? { history: true } : {},
          replace: true,
        })
      }
    />
  );
}

export const Route = createFileRoute(
  "/_chat/automations_/$environmentId/$automationId_/runs/$runId",
)({
  validateSearch: readHistorySearch,
  component: AutomationRunRoute,
});
