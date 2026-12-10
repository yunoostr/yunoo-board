import { createFileRoute } from "@tanstack/react-router";

import { BotProfilePage } from "../components/bots/BotProfilePage";
import { BOT_PROFILE_TABS, type BotProfileTab } from "../components/bots/botProfile.logic";

export const Route = createFileRoute("/_chat/bots/$botId")({
  validateSearch: (search: Record<string, unknown>): { readonly tab?: BotProfileTab } =>
    BOT_PROFILE_TABS.find((tab) => tab === search.tab) === undefined
      ? {}
      : { tab: search.tab as BotProfileTab },
  component: function BotProfileRoute() {
    return <BotProfilePage botId={Route.useParams().botId} tab={Route.useSearch().tab} />;
  },
});
