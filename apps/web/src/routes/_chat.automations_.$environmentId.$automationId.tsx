import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { EnvironmentId } from "@yunoo/contracts";

import { AutomationEditor } from "../components/automations/AutomationEditor";
import { readHistorySearch } from "../components/automations/automationRun.logic";

function AutomationEditorRoute() {
  const { environmentId, automationId } = Route.useParams();
  const { history } = Route.useSearch();
  const navigate = useNavigate();
  return (
    <AutomationEditor
      environmentId={EnvironmentId.make(environmentId)}
      automationId={automationId}
      showHistory={history === true}
      onHistory={(open) =>
        void navigate({
          to: "/automations/$environmentId/$automationId",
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

export const Route = createFileRoute("/_chat/automations_/$environmentId/$automationId")({
  validateSearch: readHistorySearch,
  component: AutomationEditorRoute,
});
