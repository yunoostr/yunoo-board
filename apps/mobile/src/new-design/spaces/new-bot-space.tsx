import { useGT } from "gt-react-native";
import { type BotLayout, type EnvironmentId, SpaceId } from "@yunoo/contracts";
import { botLayoutOfSpace } from "@yunoo/client-runtime/state/spaces";
import { useState } from "react";

import { SheetPickerRow } from "../../features/bots/SheetPickerRow";
import { useSpaceView } from "../../state/spaces";

/**
 * Where a new bot is born: the open space, else the default one of its machine, until the person
 * says otherwise. Nothing to choose, and no space named, while the machine has only one.
 */
export function useNewBotSpace(environmentId: EnvironmentId | null) {
  const { open, servers } = useSpaceView();
  const [chosen, setChosen] = useState<SpaceId | null>(null);
  const server = environmentId === null ? undefined : servers.get(environmentId);
  const several = server !== undefined && server.spaces.length > 1;
  const find = (id: string | null | undefined) => server?.spaces.find((space) => space.id === id);
  const space = several
    ? (find(chosen) ??
      (open?.environmentId === environmentId ? find(open.id) : undefined) ??
      find(server.defaultId))
    : undefined;
  return {
    spaceId: space?.id,
    /** The groups of that space only: a bot in another's would show outside any group. */
    groupsOf: (groups: BotLayout["groups"]): BotLayout["groups"] =>
      server === undefined || space === undefined
        ? groups
        : botLayoutOfSpace([], { ungrouped: [], groups }, server, space.id).groups,
    choice:
      server === undefined || space === undefined
        ? null
        : {
            value: space.name,
            actions: server.spaces.map((entry) => ({
              id: entry.id,
              title: entry.name,
              state: entry.id === space.id ? ("on" as const) : ("off" as const),
              attributes: { disabled: false },
            })),
            choose: (id: string) => setChosen(SpaceId.make(id)),
          },
  };
}

/** The space among what a new bot starts with. */
export function NewBotSpaceRow(props: {
  readonly choice: NonNullable<ReturnType<typeof useNewBotSpace>["choice"]>;
  readonly onChosen: () => void;
}) {
  const gt = useGT();
  const { choice } = props;
  return (
    <SheetPickerRow
      separated
      icon="square.grid.2x2"
      label={gt({ context: "a set of bots" })`Space`}
      value={choice.value}
      actions={choice.actions}
      onSelect={(id) => {
        choice.choose(id);
        props.onChosen();
      }}
    />
  );
}
