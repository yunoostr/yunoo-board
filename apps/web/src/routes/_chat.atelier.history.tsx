import { createFileRoute } from "@tanstack/react-router";

import { historySearch } from "../components/atelier/apps/appHistory.logic";
import { AppHistoryPage } from "../components/atelier/apps/AppHistoryPage";

function AppHistoryRoute() {
  return <AppHistoryPage search={Route.useSearch()} />;
}

export const Route = createFileRoute("/_chat/atelier/history")({
  validateSearch: historySearch,
  component: AppHistoryRoute,
});
