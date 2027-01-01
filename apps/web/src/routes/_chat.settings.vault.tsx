import { createFileRoute, Navigate } from "@tanstack/react-router";

import { hidesVault } from "../components/settings/useAvailableSettingsSearchItems";
import { VaultSettingsPanel } from "../components/vault/VaultSettings";
import { useEnvironments } from "../state/environments";

export const Route = createFileRoute("/_chat/settings/vault")({
  component: VaultSettingsRoute,
});

function VaultSettingsRoute() {
  const { isReady, environments } = useEnvironments();
  if (isReady && hidesVault(environments)) return <Navigate to="/settings/general" replace />;
  return <VaultSettingsPanel />;
}
