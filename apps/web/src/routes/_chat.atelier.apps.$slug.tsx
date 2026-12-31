import { createFileRoute } from "@tanstack/react-router";

import { NewAppPage } from "../components/new-design/atelier/NewAppPage";

function AppRoute() {
  return <NewAppPage slug={Route.useParams().slug} env={Route.useSearch().env} />;
}

export const Route = createFileRoute("/_chat/atelier/apps/$slug")({
  validateSearch: (raw: Record<string, unknown>): { env?: string | undefined } => ({
    env: typeof raw.env === "string" && raw.env !== "" ? raw.env.slice(0, 200) : undefined,
  }),
  component: AppRoute,
});
