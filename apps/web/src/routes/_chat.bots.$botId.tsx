import { createFileRoute } from "@tanstack/react-router";

import { BotProfilePage } from "../components/bots/BotProfilePage";
import { parseBotProfileSearch } from "../components/bots/botProfile.logic";

export const Route = createFileRoute("/_chat/bots/$botId")({
  validateSearch: parseBotProfileSearch,
  component: function BotProfileRoute() {
    return <BotProfilePage botId={Route.useParams().botId} tab={Route.useSearch().tab} />;
  },
});
