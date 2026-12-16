import { createFileRoute } from "@tanstack/react-router";
import { EnvironmentId, YUNOO_COLORS } from "@yunoo/contracts";

import { NewBotPage } from "../components/bots/NewBotPage";

export const Route = createFileRoute("/_chat/bots/new")({
  validateSearch: (
    search: Record<string, string | number | boolean | null | undefined>,
  ): {
    readonly role?: string;
    readonly color?: (typeof YUNOO_COLORS)[number];
    readonly template?: "team-lead";
    /** The environment to preselect; one that cannot create bots falls back to the default. */
    readonly environment?: EnvironmentId;
  } => {
    const color = YUNOO_COLORS.find((known) => known === search.color);
    return {
      ...(typeof search.role === "string" ? { role: search.role } : {}),
      ...(color === undefined ? {} : { color }),
      ...(search.template === "team-lead" ? { template: search.template } : {}),
      ...(typeof search.environment === "string" && search.environment !== ""
        ? { environment: EnvironmentId.make(search.environment) }
        : {}),
    };
  },
  component: function NewBotRoute() {
    const { role, color, template, environment } = Route.useSearch();
    return (
      <NewBotPage
        role={role ?? ""}
        color={color ?? YUNOO_COLORS[0]}
        template={template}
        environmentId={environment ?? null}
      />
    );
  },
});
