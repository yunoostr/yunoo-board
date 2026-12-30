import { useAtomValue } from "@effect/atom-react";
import { addBotGroup, removeBotGroup, renameBotGroup } from "@yunoo/client-runtime/state/bots";
import {
  botLayoutOfSpace,
  type ShownSpaces,
  withBotLayoutOfSpace,
} from "@yunoo/client-runtime/state/spaces";
import { BotGroupId, type BotLayout, type EnvironmentId, type SpaceId } from "@yunoo/contracts";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { uuidv4 } from "../../lib/uuid";
import { botEnvironment, shownBotsAtom } from "../../state/bots";
import { promptBotGroupName, useSaveBotLayout } from "../discussions/useSaveBotLayout";
import { stepBotGroup } from "./team.logic";

const hasGroup = (layout: BotLayout, id: BotGroupId) =>
  layout.groups.some((group) => group.id === id);

/**
 * What the team page may do to a machine's groups. Null while this phone may not change them, or
 * while the order on screen is not the server's own. With a space, only its groups are there: a new
 * one goes in it, and one moves among them.
 */
export function useBotGroupEdits(
  environmentId: EnvironmentId,
  space: { readonly of: ShownSpaces; readonly id: SpaceId } | null = null,
) {
  const shown = useAtomValue(shownBotsAtom(environmentId));
  const permitted = useAtomValue(botEnvironment.setLayout.permissionAtom(environmentId));
  const saveAll = useSaveBotLayout(environmentId);
  if (!shown.live || shown.layout === null || !permitted) return null;
  const save = (failureTitle: string, change: (layout: BotLayout) => BotLayout | null) =>
    saveAll(failureTitle, (layout, bots) => {
      if (space === null) return change(layout);
      const next = change(botLayoutOfSpace(bots, layout, space.of, space.id));
      return next === null ? null : withBotLayoutOfSpace(layout, space.of, space.id, next);
    });
  return {
    groups:
      space === null
        ? shown.layout.groups
        : botLayoutOfSpace(shown.bots ?? [], shown.layout, space.of, space.id).groups,
    create: () => {
      const failureTitle = m(msg("Could not create the group"));
      promptBotGroupName({
        title: m(msg({ context: "title, names a new group of bots" })`New group`),
        initialValue: "",
        confirmText: m(msg({ context: "verb, confirms a new group of bots" })`Create`),
        failureTitle,
        onName: (name) => {
          const id = BotGroupId.make(uuidv4());
          save(failureTitle, (layout) => addBotGroup(layout, id, name));
        },
      });
    },
    rename: (group: { readonly id: BotGroupId; readonly name: string }) => {
      const failureTitle = m(msg("Could not rename the group"));
      promptBotGroupName({
        title: m(msg("Rename group")),
        initialValue: group.name,
        confirmText: m(msg({ context: "verb, confirms renaming a group of bots" })`Rename`),
        failureTitle,
        onName: (name) => {
          if (name === group.name) return;
          save(failureTitle, (layout) => {
            if (hasGroup(layout, group.id)) return renameBotGroup(layout, group.id, name);
            Dialog.alert(failureTitle, m(msg("This group no longer exists.")));
            return null;
          });
        },
      });
    },
    step: (id: BotGroupId, step: -1 | 1) =>
      save(m(msg("Could not move the group")), (layout) => stepBotGroup(layout, id, step)),
    remove: (group: { readonly id: BotGroupId; readonly name: string }) =>
      Dialog.confirm({
        title: m(msg`Delete the group ${{ name: group.name }}?`),
        message: m(msg("Only the group goes away. Its bots stay, without a group.")),
        confirmText: m(msg({ context: "verb, confirms deleting a group of bots" })`Delete`),
        destructive: true,
        onConfirm: () =>
          save(m(msg("Could not delete the group")), (layout) =>
            hasGroup(layout, group.id) ? removeBotGroup(layout, group.id) : null,
          ),
      }),
  };
}
