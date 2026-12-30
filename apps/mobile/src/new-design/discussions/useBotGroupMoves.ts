import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@yunoo/client-runtime/errors";
import { isLostTransportCause } from "@yunoo/client-runtime/rpc";
import { addBotGroup } from "@yunoo/client-runtime/state/bots";
import { BotGroupId, type BotId, type BotLayout, type EnvironmentId } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { botEnvironment, shownBotsAtom } from "../../state/bots";
import { ENVIRONMENT_REQUEST_INTERRUPTED } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { groupOf, putInGroup } from "./discussions.logic";

/** The server refuses a longer name. */
const GROUP_NAME_MAX_LENGTH = 64;

/**
 * The groups a bot can go in, and the moves. Null while this phone may not move it, or while the
 * order on screen is not the server's own: a move would write an old one back.
 */
export function useBotGroupMoves(environmentId: EnvironmentId, botId: BotId) {
  const shown = useAtomValue(shownBotsAtom(environmentId));
  const permitted = useAtomValue(botEnvironment.setLayout.permissionAtom(environmentId));
  const setLayout = useAtomCommand(botEnvironment.setLayout, { reportFailure: false });
  if (!shown.live || shown.layout === null || !permitted) return null;

  const save = async (change: (layout: BotLayout) => BotLayout, groupId: BotGroupId | null) => {
    // Read again now: the order may have changed on the computer since the sheet opened.
    const { live, bots, layout } = appAtomRegistry.get(shownBotsAtom(environmentId));
    const title = m(msg("Could not change the bot's group"));
    if (!live || bots === null || layout === null) {
      Dialog.alert(title, m(msg("Check the connection and try again.")));
      return;
    }
    const next = putInGroup(bots, change(layout), botId, groupId);
    if (next === null) return;
    const result = await setLayout({ environmentId, input: next });
    if (result._tag === "Success") return;
    Dialog.alert(
      title,
      // The server may have applied it: only the list tells, once it is back.
      isLostTransportCause(result.cause)
        ? m(ENVIRONMENT_REQUEST_INTERRUPTED)
        : (errorDisplayMessage(Cause.squash(result.cause), m) ??
            m(msg("Check the connection and try again."))),
    );
  };
  return {
    groups: shown.layout.groups,
    current: groupOf(shown.layout, botId),
    moveTo: (groupId: BotGroupId | null) => void save((layout) => layout, groupId),
    moveToNew: () =>
      Dialog.prompt({
        title: m(msg({ context: "title, names a new group of bots" })`New group`),
        placeholder: m(msg("Group name")),
        initialValue: "",
        confirmText: m(msg({ context: "verb, confirms a new group of bots" })`Create`),
        onConfirm: (typed) => {
          const name = typed.trim();
          if (name === "" || name.length > GROUP_NAME_MAX_LENGTH) {
            Dialog.alert(
              m(msg("Could not create the group")),
              m(msg`A group's name has 1 to ${{ max: GROUP_NAME_MAX_LENGTH }} characters.`),
            );
            return;
          }
          const id = BotGroupId.make(uuidv4());
          void save((layout) => addBotGroup(layout, id, name), id);
        },
      }),
  };
}
