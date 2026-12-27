import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { EnvironmentId } from "@yunoo/contracts";

import { AutomationProposalPage } from "../components/automations/AutomationProposalPage";
import { readHistorySearch } from "../components/automations/automationRun.logic";

function AutomationProposalRoute() {
  const { environmentId, automationId } = Route.useParams();
  const { history } = Route.useSearch();
  const navigate = useNavigate();
  return (
    <AutomationProposalPage
      environmentId={EnvironmentId.make(environmentId)}
      automationId={automationId}
      showHistory={history === true}
      onHistory={(open) =>
        void navigate({
          to: "/automations/$environmentId/$automationId/proposal",
          params: { environmentId, automationId },
          search: open ? { history: true } : {},
          replace: true,
          // The page stays: nothing on it is left behind.
          ignoreBlocker: true,
        })
      }
    />
  );
}

export const Route = createFileRoute("/_chat/automations_/$environmentId/$automationId_/proposal")({
  validateSearch: readHistorySearch,
  component: AutomationProposalRoute,
});
