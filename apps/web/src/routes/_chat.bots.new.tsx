import { createFileRoute } from "@tanstack/react-router";
import {
  EnvironmentId,
  YUNOO_ACCESSORIES,
  YUNOO_COLORS,
  type YunooAccessory,
} from "@yunoo/contracts";

import { NewBotPage } from "../components/bots/NewBotPage";
import { useAppFrame } from "../components/new-design/appFrameSlots";
import { NewBot } from "../components/new-design/bot/NewBot";

export const Route = createFileRoute("/_chat/bots/new")({
  validateSearch: (
    search: Record<string, string | number | boolean | null | undefined>,
  ): {
    readonly role?: string;
    readonly color?: (typeof YUNOO_COLORS)[number];
    readonly accessory?: YunooAccessory;
    readonly template?: "team-lead";
    /** The environment to preselect; one that cannot create bots falls back to the default. */
    readonly environment?: EnvironmentId;
  } => {
    const color = YUNOO_COLORS.find((known) => known === search.color);
    const accessory = YUNOO_ACCESSORIES.find((known) => known === search.accessory);
    return {
      ...(typeof search.role === "string" ? { role: search.role } : {}),
      ...(color === undefined ? {} : { color }),
      ...(accessory === undefined ? {} : { accessory }),
      ...(search.template === "team-lead" ? { template: search.template } : {}),
      ...(typeof search.environment === "string" && search.environment !== ""
        ? { environment: EnvironmentId.make(search.environment) }
        : {}),
    };
  },
  component: function NewBotRoute() {
    const { role, color, accessory, template, environment } = Route.useSearch();
    const Page = useAppFrame() === null ? NewBotPage : NewBot;
    return (
      <Page
        role={role ?? ""}
        color={color ?? YUNOO_COLORS[0]}
        accessory={accessory}
        template={template}
        environmentId={environment ?? null}
      />
    );
  },
});
