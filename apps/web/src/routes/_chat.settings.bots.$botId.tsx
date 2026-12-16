import { createFileRoute } from "@tanstack/react-router";

import { LegacyBotRedirect } from "../components/bots/LegacyBotRedirect";

// The address from before bots had an environment: it still opens the bot it named.
export const Route = createFileRoute("/_chat/settings/bots/$botId")({
  component: function LegacyBotSettingsRoute() {
    return <LegacyBotRedirect botId={Route.useParams().botId} settings />;
  },
});
