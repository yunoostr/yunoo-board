import { createFileRoute } from "@tanstack/react-router";

import { NewServerPage } from "../components/new-design/atelier/NewServerPage";

function ServerRoute() {
  return <NewServerPage name={Route.useParams().name} env={Route.useSearch().env} />;
}

export const Route = createFileRoute("/_chat/atelier/servers/$name")({
  validateSearch: (raw: Record<string, unknown>): { env?: string | undefined } => ({
    env: typeof raw.env === "string" && raw.env !== "" ? raw.env.slice(0, 200) : undefined,
  }),
  component: ServerRoute,
});
