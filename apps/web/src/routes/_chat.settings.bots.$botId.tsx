import { BotId } from "@yunoo/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { BotSettingsPanel } from "../components/settings/BotSettingsPanel";

function BotSettingsRoute() {
  const { botId } = Route.useParams();
  return <BotSettingsPanel botId={BotId.make(botId)} />;
}

export const Route = createFileRoute("/_chat/settings/bots/$botId")({
  component: BotSettingsRoute,
});
