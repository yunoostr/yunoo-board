import { createFileRoute } from "@tanstack/react-router";

import { BotProfilePage } from "../components/bots/BotProfilePage";
import { parseBotProfileSearch } from "../components/bots/botProfile.logic";
import { useAppFrame } from "../components/new-design/appFrameSlots";
import { BotPage } from "../components/new-design/bot/BotPage";

export const Route = createFileRoute("/_chat/bots/$environmentId/$botId/profile")({
  validateSearch: parseBotProfileSearch,
  component: function BotProfileRoute() {
    const { environmentId, botId } = Route.useParams();
    const { tab } = Route.useSearch();
    return useAppFrame() === null ? (
      <BotProfilePage environmentId={environmentId} botId={botId} tab={tab} />
    ) : (
      <BotPage environmentId={environmentId} botId={botId} tab={tab} />
    );
  },
});
