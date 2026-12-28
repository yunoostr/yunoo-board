import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { EnvironmentId } from "@yunoo/contracts";

import { CodeWorkflowPage } from "../components/automations/CodeWorkflowPage";
import { readCodeWorkflowSearch } from "../components/automations/codeWorkflow.logic";

function CodeWorkflowRoute() {
  const { environmentId } = Route.useParams();
  const navigate = useNavigate();
  return (
    <CodeWorkflowPage
      key={environmentId}
      environmentId={EnvironmentId.make(environmentId)}
      search={Route.useSearch()}
      onGo={(search, replace = false) =>
        void navigate({
          to: "/automations/$environmentId/code",
          params: { environmentId },
          search,
          replace,
        })
      }
    />
  );
}

export const Route = createFileRoute("/_chat/automations_/$environmentId/code")({
  validateSearch: readCodeWorkflowSearch,
  component: CodeWorkflowRoute,
});
