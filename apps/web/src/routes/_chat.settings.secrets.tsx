import { createFileRoute, Navigate } from "@tanstack/react-router";

import { SecretsSettingsPanel } from "../components/settings/SecretsSettings";
import { hidesSecrets } from "../components/settings/useAvailableSettingsSearchItems";
import { useEnvironments } from "../state/environments";

export const Route = createFileRoute("/_chat/settings/secrets")({
  component: SecretsSettingsRoute,
});

function SecretsSettingsRoute() {
  const { isReady, environments } = useEnvironments();
  if (isReady && hidesSecrets(environments)) return <Navigate to="/settings/general" replace />;
  return <SecretsSettingsPanel />;
}
