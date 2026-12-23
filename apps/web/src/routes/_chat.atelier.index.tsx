import { createFileRoute } from "@tanstack/react-router";

import { AtelierPage, type AtelierSearch, isAtelierView } from "../components/atelier/AtelierPage";

const SEARCH_MAX = 200;

function AtelierRoute() {
  return <AtelierPage search={Route.useSearch()} />;
}

export const Route = createFileRoute("/_chat/atelier/")({
  validateSearch: (raw: Record<string, unknown>): AtelierSearch => ({
    q: typeof raw.q === "string" && raw.q !== "" ? raw.q.slice(0, SEARCH_MAX) : undefined,
    view: isAtelierView(raw.view) ? raw.view : undefined,
    bot: typeof raw.bot === "string" && raw.bot !== "" ? raw.bot.slice(0, SEARCH_MAX) : undefined,
  }),
  component: AtelierRoute,
});
