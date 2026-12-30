import { createFileRoute, Navigate } from "@tanstack/react-router";

import { ProtectionSettingsPanel } from "../components/protection/ProtectionSettings";
import { hidesAppProtection } from "../components/settings/useAvailableSettingsSearchItems";
import { useEnvironments } from "../state/environments";

export const Route = createFileRoute("/_chat/settings/app-protection")({
  component: AppProtectionSettingsRoute,
});

function AppProtectionSettingsRoute() {
  const { isReady, environments } = useEnvironments();
  if (isReady && hidesAppProtection(environments)) {
    return <Navigate to="/settings/general" replace />;
  }
  return <ProtectionSettingsPanel />;
}
