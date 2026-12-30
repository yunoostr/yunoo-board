import { useAtomValue } from "@effect/atom-react";
import { addBotGroup } from "@yunoo/client-runtime/state/bots";
import { botLayoutOfSpace, spaceOfBot } from "@yunoo/client-runtime/state/spaces";
import { BotGroupId, type BotId, type EnvironmentId } from "@yunoo/contracts";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { uuidv4 } from "../../lib/uuid";
import { botEnvironment, shownBotsAtom } from "../../state/bots";
import { useSpaceView } from "../../state/spaces";
import { groupOf, putInGroup } from "./discussions.logic";
import { promptBotGroupName, useSaveBotLayout } from "./useSaveBotLayout";

/**
 * The groups of its space a bot can go in, and the moves. Null while this phone may not move it, or
 * while the order on screen is not the server's own: a move would write an old one back.
 */
export function useBotGroupMoves(environmentId: EnvironmentId, botId: BotId) {
  const shown = useAtomValue(shownBotsAtom(environmentId));
  const permitted = useAtomValue(botEnvironment.setLayout.permissionAtom(environmentId));
  const save = useSaveBotLayout(environmentId);
  const server = useSpaceView().servers.get(environmentId);
  if (!shown.live || shown.layout === null || !permitted) return null;
  const spaceId = server === undefined ? undefined : spaceOfBot(server, botId);
  const groups =
    server === undefined || spaceId === undefined
      ? shown.layout.groups
      : botLayoutOfSpace([], { ...shown.layout, ungrouped: [] }, server, spaceId).groups;
  const current = groupOf(shown.layout, botId);

  const failed = () => m(msg("Could not change the bot's group"));
  return {
    groups,
    current: groups.some((group) => group.id === current) ? current : null,
    moveTo: (groupId: BotGroupId | null) =>
      save(failed(), (layout, bots) => putInGroup(bots, layout, botId, groupId)),
    moveToNew: () =>
      promptBotGroupName({
        title: m(msg({ context: "title, names a new group of bots" })`New group`),
        initialValue: "",
        confirmText: m(msg({ context: "verb, confirms a new group of bots" })`Create`),
        failureTitle: m(msg("Could not create the group")),
        onName: (name) => {
          const id = BotGroupId.make(uuidv4());
          save(failed(), (layout, bots) => {
            const next = addBotGroup(layout, id, name);
            // In the space of the bot: in another one, the bot would show outside it.
            const placed =
              spaceId === undefined
                ? next
                : {
                    ...next,
                    groups: next.groups.map((group) =>
                      group.id === id ? { ...group, spaceId } : group,
                    ),
                  };
            return putInGroup(bots, placed, botId, id);
          });
        },
      }),
  };
}
