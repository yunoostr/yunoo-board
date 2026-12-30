import { createFileRoute } from "@tanstack/react-router";

import { BotsPage } from "../components/bots/BotsPage";
import { useAppFrame } from "../components/new-design/appFrameSlots";
import { TeamPage } from "../components/new-design/team/TeamPage";

export const Route = createFileRoute("/_chat/bots/")({
  component: function BotsRoute() {
    return useAppFrame() === null ? <BotsPage /> : <TeamPage />;
  },
});
