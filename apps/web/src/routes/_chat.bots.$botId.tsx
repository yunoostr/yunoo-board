import { createFileRoute } from "@tanstack/react-router";

import { BotProfilePage } from "../components/bots/BotProfilePage";

export const Route = createFileRoute("/_chat/bots/$botId")({
  component: function BotProfileRoute() {
    return <BotProfilePage botId={Route.useParams().botId} />;
  },
});
