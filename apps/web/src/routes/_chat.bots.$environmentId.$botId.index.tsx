import { createFileRoute } from "@tanstack/react-router";

import { BotHome } from "../components/bots/BotHome";

export const Route = createFileRoute("/_chat/bots/$environmentId/$botId/")({
  component: function BotHomeRoute() {
    const { environmentId, botId } = Route.useParams();
    // Keyed so another bot starts over: the route keeps this component when only the bot changes.
    return (
      <BotHome key={`${environmentId}:${botId}`} environmentId={environmentId} botId={botId} />
    );
  },
});
