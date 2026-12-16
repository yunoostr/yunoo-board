import { createFileRoute } from "@tanstack/react-router";
import { BotSettingsPanel } from "../components/settings/BotSettingsPanel";

function BotSettingsRoute() {
  const { environmentId, botId } = Route.useParams();
  return <BotSettingsPanel environmentId={environmentId} botId={botId} />;
}

export const Route = createFileRoute("/_chat/settings/bots/$environmentId/$botId")({
  component: BotSettingsRoute,
});
