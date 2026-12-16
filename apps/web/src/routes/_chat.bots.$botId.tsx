import { createFileRoute } from "@tanstack/react-router";

import { LegacyBotRedirect } from "../components/bots/LegacyBotRedirect";
import { parseBotProfileSearch } from "../components/bots/botProfile.logic";

// The address from before bots had an environment: it still opens the bot it named.
export const Route = createFileRoute("/_chat/bots/$botId")({
  validateSearch: parseBotProfileSearch,
  component: function LegacyBotProfileRoute() {
    return <LegacyBotRedirect botId={Route.useParams().botId} tab={Route.useSearch().tab} />;
  },
});
