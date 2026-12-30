import { StackActions, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { useSelectWorkspaceDetail } from "../../features/layout/workspace/useSelectWorkspaceDetail";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { NdIcon } from "../NdIcon";
import { NdRow } from "../NdRow";
import { NdSheet } from "../NdSheet";
import { BotSpaceRows, ChangeSpaceRow } from "../spaces/SpaceRows";
import { useBotSpaceMoves } from "../spaces/useSpaceActions";
import { useSheetChoice } from "../useSheetChoice";
import { useBotGroupMoves } from "./useBotGroupMoves";

/** What a long press on a bot offers, and the menu of its page. Mount it with a `key` per bot. */
export function BotActionsSheet(props: {
  readonly entry: DirectoryBot;
  readonly open: boolean;
  readonly onClose: () => void;
  /** On the bot's own page, which stays under what the sheet opens; null when it cannot be edited. */
  readonly ownPage?: { readonly onEdit: (() => void) | null };
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const { environmentId, bot } = props.entry;
  const moves = useBotGroupMoves(environmentId, bot.id);
  const spaceMoves = useBotSpaceMoves(environmentId, bot);
  const [choosing, setChoosing] = useState<"group" | "space" | null>(null);
  const { choose, onClosed } = useSheetChoice(props.onClose);
  const { ownPage } = props;
  const openPage = (focusComposer: boolean) => {
    const params = {
      environmentId: String(environmentId),
      botId: String(bot.id),
      focusComposer,
    };
    if (ownPage) navigation.dispatch(StackActions.push("Bot", params));
    else selectDetail({ name: "Bot", params });
  };
  const checked = (current: boolean) =>
    current ? <NdIcon name="checkmark" tintColorClassName="accent-nd-text" /> : undefined;
  const inGroups = choosing === "group" && moves !== null;
  const inSpaces = choosing === "space" && spaceMoves !== null;
  return (
    <NdSheet
      open={props.open}
      onClose={props.onClose}
      onClosed={() => {
        setChoosing(null);
        onClosed();
      }}
      title={
        inGroups
          ? gt({ context: "title above the groups a bot can go in" })`Put ${{ name: bot.name }} in`
          : inSpaces
            ? gt({
                context: "title above the spaces a bot can go in",
              })`Put ${{ name: bot.name }} in`
            : bot.name
      }
      {...(inGroups || inSpaces ? { onBack: () => setChoosing(null) } : {})}
    >
      {inGroups ? (
        <>
          {moves.groups.map((group) => (
            <NdRow
              key={group.id}
              title={group.name}
              selected={group.id === moves.current}
              trailing={checked(group.id === moves.current)}
              onPress={choose(() => moves.moveTo(group.id))}
            />
          ))}
          <NdRow
            title={gt`No group`}
            selected={moves.current === null}
            trailing={checked(moves.current === null)}
            onPress={choose(() => moves.moveTo(null))}
          />
          <NdRow icon="plus" title={gt`New group…`} onPress={choose(moves.moveToNew)} />
        </>
      ) : inSpaces ? (
        <BotSpaceRows
          moves={spaceMoves}
          onChoose={(space) => choose(() => void spaceMoves.moveTo(space))()}
        />
      ) : (
        <>
          {ownPage === undefined ? (
            <NdRow
              icon="person.crop.circle"
              title={gt({ context: "opens a bot's own page, from its menu" })`Its page`}
              onPress={choose(() => openPage(false))}
            />
          ) : ownPage.onEdit === null ? null : (
            <NdRow
              icon="pencil"
              title={gt({ context: "button, changes a bot's name, role and face" })`Edit`}
              onPress={choose(ownPage.onEdit)}
            />
          )}
          <NdRow icon="plus" title={gt`New thread`} onPress={choose(() => openPage(true))} />
          {moves === null ? null : (
            <NdRow icon="folder" title={gt`Put in a group`} onPress={() => setChoosing("group")} />
          )}
          {spaceMoves === null ? null : <ChangeSpaceRow onPress={() => setChoosing("space")} />}
        </>
      )}
    </NdSheet>
  );
}
