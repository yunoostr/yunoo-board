import { createFileRoute } from "@tanstack/react-router";

import { BotHome } from "../components/bots/BotHome";

export const Route = createFileRoute("/_chat/bots/$environmentId/$botId/")({
  component: function BotHomeRoute() {
    const { environmentId, botId } = Route.useParams();
    return <BotHome environmentId={environmentId} botId={botId} />;
  },
});
