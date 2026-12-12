import { createFileRoute } from "@tanstack/react-router";
import { ConnectionsSettings } from "../components/settings/ConnectionsSettings";

function SettingsConnectionsRoute() {
  return <ConnectionsSettings view="environments" />;
}

export const Route = createFileRoute("/_chat/settings/connections")({
  validateSearch: (
    search: Record<string, string | number | boolean | null | undefined>,
  ): { readonly add?: true } => (search.add === true ? { add: true } : {}),
  component: SettingsConnectionsRoute,
});
