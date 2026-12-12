import { createFileRoute } from "@tanstack/react-router";
import { YUNOO_COLORS } from "@yunoo/contracts";

import { NewBotPage } from "../components/bots/NewBotPage";

export const Route = createFileRoute("/_chat/bots/new")({
  validateSearch: (
    search: Record<string, string | number | boolean | null | undefined>,
  ): { readonly role?: string; readonly color?: (typeof YUNOO_COLORS)[number] } => {
    const color = YUNOO_COLORS.find((known) => known === search.color);
    return {
      ...(typeof search.role === "string" ? { role: search.role } : {}),
      ...(color === undefined ? {} : { color }),
    };
  },
  component: function NewBotRoute() {
    const { role, color } = Route.useSearch();
    return <NewBotPage role={role ?? ""} color={color ?? YUNOO_COLORS[0]} />;
  },
});
