import { createFileRoute } from "@tanstack/react-router";

import { TeamPage } from "../components/new-design/team/TeamPage";

export const Route = createFileRoute("/_chat/bots/")({
  component: function BotsRoute() {
    return <TeamPage />;
  },
});
