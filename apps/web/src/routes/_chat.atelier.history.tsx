import { createFileRoute } from "@tanstack/react-router";

import { historySearch } from "../components/atelier/apps/appHistory.logic";
import { NewAppHistoryPage } from "../components/new-design/atelier/NewAppHistoryPage";

function AppHistoryRoute() {
  return <NewAppHistoryPage search={Route.useSearch()} />;
}

export const Route = createFileRoute("/_chat/atelier/history")({
  validateSearch: historySearch,
  component: AppHistoryRoute,
});
