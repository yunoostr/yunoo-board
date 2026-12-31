import { createFileRoute } from "@tanstack/react-router";

import { ServerPage } from "../components/atelier/servers/ServerPage";
import { useAppFrame } from "../components/new-design/appFrameSlots";
import { NewServerPage } from "../components/new-design/atelier/NewServerPage";

function ServerRoute() {
  const Page = useAppFrame() === null ? ServerPage : NewServerPage;
  return <Page name={Route.useParams().name} env={Route.useSearch().env} />;
}

export const Route = createFileRoute("/_chat/atelier/servers/$name")({
  validateSearch: (raw: Record<string, unknown>): { env?: string | undefined } => ({
    env: typeof raw.env === "string" && raw.env !== "" ? raw.env.slice(0, 200) : undefined,
  }),
  component: ServerRoute,
});
