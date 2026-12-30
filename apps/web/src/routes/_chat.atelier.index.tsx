import { createFileRoute } from "@tanstack/react-router";

import { AtelierPage } from "../components/atelier/AtelierPage";
import { type AtelierSearch, isAtelierView } from "../components/atelier/atelierSearch";
import { useAppFrame } from "../components/new-design/appFrameSlots";
import { NewAtelierPage } from "../components/new-design/atelier/NewAtelierPage";

const SEARCH_MAX = 200;

function AtelierRoute() {
  const Page = useAppFrame() === null ? AtelierPage : NewAtelierPage;
  return <Page search={Route.useSearch()} />;
}

export const Route = createFileRoute("/_chat/atelier/")({
  validateSearch: (raw: Record<string, unknown>): AtelierSearch => ({
    q: typeof raw.q === "string" && raw.q !== "" ? raw.q.slice(0, SEARCH_MAX) : undefined,
    view: isAtelierView(raw.view) ? raw.view : undefined,
    bot: typeof raw.bot === "string" && raw.bot !== "" ? raw.bot.slice(0, SEARCH_MAX) : undefined,
    env: typeof raw.env === "string" && raw.env !== "" ? raw.env.slice(0, SEARCH_MAX) : undefined,
    show: raw.show === "given" || raw.show === "unused" ? raw.show : undefined,
    source:
      typeof raw.source === "string" && raw.source !== ""
        ? raw.source.slice(0, SEARCH_MAX)
        : undefined,
    tab: raw.tab === "apps" || raw.tab === "skills" ? raw.tab : undefined,
    reconnect: raw.reconnect === true ? true : undefined,
  }),
  component: AtelierRoute,
});
