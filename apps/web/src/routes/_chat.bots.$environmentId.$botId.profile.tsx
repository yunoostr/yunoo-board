import { createFileRoute } from "@tanstack/react-router";

import { BotProfilePage } from "../components/bots/BotProfilePage";
import { parseBotProfileSearch } from "../components/bots/botProfile.logic";

export const Route = createFileRoute("/_chat/bots/$environmentId/$botId/profile")({
  validateSearch: parseBotProfileSearch,
  component: function BotProfileRoute() {
    const { environmentId, botId } = Route.useParams();
    return (
      <BotProfilePage environmentId={environmentId} botId={botId} tab={Route.useSearch().tab} />
    );
  },
});
