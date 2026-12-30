import { createFileRoute } from "@tanstack/react-router";

import { historySearch } from "../components/atelier/apps/appHistory.logic";
import { AppHistoryPage } from "../components/atelier/apps/AppHistoryPage";
import { useAppFrame } from "../components/new-design/appFrameSlots";
import { NewAppHistoryPage } from "../components/new-design/atelier/NewAppHistoryPage";

function AppHistoryRoute() {
  const Page = useAppFrame() === null ? AppHistoryPage : NewAppHistoryPage;
  return <Page search={Route.useSearch()} />;
}

export const Route = createFileRoute("/_chat/atelier/history")({
  validateSearch: historySearch,
  component: AppHistoryRoute,
});
