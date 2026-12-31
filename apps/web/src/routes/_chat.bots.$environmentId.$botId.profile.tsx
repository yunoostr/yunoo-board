import { createFileRoute } from "@tanstack/react-router";

import { parseBotProfileSearch } from "../components/bots/botProfile.logic";
import { BotPage } from "../components/new-design/bot/BotPage";

export const Route = createFileRoute("/_chat/bots/$environmentId/$botId/profile")({
  validateSearch: parseBotProfileSearch,
  component: function BotProfileRoute() {
    const { environmentId, botId } = Route.useParams();
    const { tab } = Route.useSearch();
    return <BotPage environmentId={environmentId} botId={botId} tab={tab} />;
  },
});
