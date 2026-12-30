import { spaceOfNewBot } from "@yunoo/client-runtime/state/open-space";
import { botLayoutOfSpace } from "@yunoo/client-runtime/state/spaces";
import { type BotLayout, type EnvironmentId, SpaceId } from "@yunoo/contracts";
import { useState } from "react";

import { useSpaceView } from "../../state/spaces";

/** Where a new bot is born, and the choice of it while its machine has several spaces. */
export function useNewBotSpace(environmentId: EnvironmentId | null) {
  const view = useSpaceView();
  const [chosen, setChosen] = useState<SpaceId | null>(null);
  const server = environmentId === null ? undefined : view.servers.get(environmentId);
  const born = spaceOfNewBot(view, environmentId, chosen);
  return {
    spaceId: born?.space.id,
    /** The groups of that space only: a bot in another's would show outside any group. */
    groupsOf: (groups: BotLayout["groups"]): BotLayout["groups"] =>
      server === undefined || born === null
        ? groups
        : botLayoutOfSpace([], { ungrouped: [], groups }, server, born.space.id).groups,
    choice:
      born === null
        ? null
        : {
            value: born.space.name,
            actions: born.spaces.map((entry) => ({
              id: entry.id,
              title: entry.name,
              state: entry.id === born.space.id ? ("on" as const) : ("off" as const),
              attributes: { disabled: false },
            })),
            choose: (id: string) => setChosen(SpaceId.make(id)),
          },
  };
}
