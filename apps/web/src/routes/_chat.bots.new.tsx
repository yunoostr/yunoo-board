import { createFileRoute } from "@tanstack/react-router";

import { NewBotPage } from "../components/bots/NewBotPage";

export const Route = createFileRoute("/_chat/bots/new")({
  validateSearch: (
    search: Record<string, string | number | boolean | null | undefined>,
  ): { readonly role?: string } => (typeof search.role === "string" ? { role: search.role } : {}),
  component: function NewBotRoute() {
    return <NewBotPage role={Route.useSearch().role ?? ""} />;
  },
});
