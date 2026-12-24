import { createFileRoute } from "@tanstack/react-router";
import { EnvironmentId } from "@yunoo/contracts";

import { AutomationEditor } from "../components/automations/AutomationEditor";

function AutomationEditorRoute() {
  const { environmentId, automationId } = Route.useParams();
  return (
    <AutomationEditor
      environmentId={EnvironmentId.make(environmentId)}
      automationId={automationId}
    />
  );
}

export const Route = createFileRoute("/_chat/automations_/$environmentId/$automationId")({
  component: AutomationEditorRoute,
});
