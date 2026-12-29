import { createFileRoute, Navigate } from "@tanstack/react-router";

import { ComposioSettingsPanel } from "../components/composio/ComposioSettings";
import { hidesComposio } from "../components/settings/useAvailableSettingsSearchItems";
import { useEnvironments } from "../state/environments";

export const Route = createFileRoute("/_chat/settings/composio")({
  component: ComposioSettingsRoute,
});

function ComposioSettingsRoute() {
  const { isReady, environments } = useEnvironments();
  if (isReady && hidesComposio(environments)) return <Navigate to="/settings/general" replace />;
  return <ComposioSettingsPanel />;
}
