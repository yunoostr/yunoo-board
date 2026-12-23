import { createFileRoute } from "@tanstack/react-router";

import { AutomationsPage, type AutomationsSearch } from "../components/automations/AutomationsPage";

const SEARCH_MAX = 200;

function AutomationsRoute() {
  return <AutomationsPage search={Route.useSearch()} />;
}

export const Route = createFileRoute("/_chat/automations")({
  validateSearch: (raw: Record<string, unknown>): AutomationsSearch => ({
    q: typeof raw.q === "string" && raw.q !== "" ? raw.q.slice(0, SEARCH_MAX) : undefined,
    env: typeof raw.env === "string" && raw.env !== "" ? raw.env.slice(0, SEARCH_MAX) : undefined,
    id: typeof raw.id === "string" && raw.id !== "" ? raw.id.slice(0, SEARCH_MAX) : undefined,
  }),
  component: AutomationsRoute,
});
