import { createFileRoute } from "@tanstack/react-router";

import { useAppFrame } from "../components/new-design/appFrameSlots";
import { AutomationsHome } from "../components/new-design/automations/AutomationsHome";
import { AutomationsPage, type AutomationsSearch } from "../components/automations/AutomationsPage";

const SEARCH_MAX = 200;

function AutomationsRoute() {
  const search = Route.useSearch();
  return useAppFrame() === null ? (
    <AutomationsPage search={search} />
  ) : (
    <AutomationsHome search={search} />
  );
}

export const Route = createFileRoute("/_chat/automations")({
  validateSearch: (raw: Record<string, unknown>): AutomationsSearch => ({
    q: typeof raw.q === "string" && raw.q !== "" ? raw.q.slice(0, SEARCH_MAX) : undefined,
    templates: raw.templates === true ? true : undefined,
    env: typeof raw.env === "string" && raw.env !== "" ? raw.env.slice(0, SEARCH_MAX) : undefined,
    id: typeof raw.id === "string" && raw.id !== "" ? raw.id.slice(0, SEARCH_MAX) : undefined,
  }),
  component: AutomationsRoute,
});
