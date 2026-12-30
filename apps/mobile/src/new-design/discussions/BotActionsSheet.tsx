import { useGT } from "gt-react-native";
import { useRef, useState } from "react";

import { useSelectWorkspaceDetail } from "../../features/layout/workspace/useSelectWorkspaceDetail";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { NdIcon } from "../NdIcon";
import { NdRow } from "../NdRow";
import { NdSheet } from "../NdSheet";
import { BotSpaceRows, ChangeSpaceRow } from "../spaces/SpaceRows";
import { useBotSpaceMoves } from "../spaces/useSpaceActions";
import { useBotGroupMoves } from "./useBotGroupMoves";

/** What a long press on a bot offers. Mount it with a `key` per bot. */
export function BotActionsSheet(props: {
  readonly entry: DirectoryBot;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const selectDetail = useSelectWorkspaceDetail();
  const { environmentId, bot } = props.entry;
  const moves = useBotGroupMoves(environmentId, bot.id);
  const spaceMoves = useBotSpaceMoves(environmentId, bot);
  const [choosing, setChoosing] = useState<"group" | "space" | null>(null);
  // It runs once the sheet is gone: UIKit drops a page or a dialog shown while one leaves.
  const chosen = useRef<(() => void) | null>(null);
  const choose = (action: () => void) => () => {
    chosen.current = action;
    props.onClose();
  };
  const openPage = (focusComposer: boolean) =>
    selectDetail({
      name: "Bot",
      params: { environmentId: String(environmentId), botId: String(bot.id), focusComposer },
    });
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
        const action = chosen.current;
        chosen.current = null;
        action?.();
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
          <NdRow
            icon="person.crop.circle"
            title={gt({ context: "opens a bot's own page, from its menu" })`Its page`}
            onPress={choose(() => openPage(false))}
          />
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
