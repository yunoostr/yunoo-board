import type { MenuAction } from "@react-native-menu/menu";
import { useGT } from "gt-react-native";
import { Fragment } from "react";
import { View } from "react-native";

import type { AppSymbolName } from "../../components/ui/AppSymbol.android";
import type { ThreadRowMenu } from "../../features/threads/thread-list-v2-items";
import { NdIcon } from "../NdIcon";
import { NdRow } from "../NdRow";
import { submenuOf, threadActionParts } from "./bot-threads.logic";

const ICONS: Readonly<Record<string, AppSymbolName>> = {
  rename: "pencil",
  pin: "pin",
  unpin: "pin.slash",
  "mark-unread": "envelope.badge",
  settle: "checkmark",
  unsettle: "arrow.uturn.backward",
  unsnooze: "clock",
  snooze: "moon",
  copy: "doc.on.doc",
  move: "folder",
  "move-workspace": "folder",
  more: "ellipsis",
  archive: "archivebox",
  delete: "trash",
};

/** A thread's menu as the rows of a sheet, or those of the submenu opened from it. */
export function ThreadActionRows(props: {
  readonly menu: ThreadRowMenu;
  readonly submenu: MenuAction | null;
  readonly onSubmenu: (action: MenuAction) => void;
  /** Runs once the sheet is closed. */
  readonly onChoose: (id: string, run: () => void) => void;
}) {
  const gt = useGT();
  const { menu, submenu } = props;
  const row = (action: MenuAction) => {
    const id = action.id ?? "";
    const icon = submenu === null ? ICONS[id] : undefined;
    const current = action.state === "on";
    const opensMore = submenuOf(action) !== null;
    return (
      <NdRow
        key={id}
        {...(icon ? { icon } : {})}
        title={action.title}
        disabled={action.attributes?.disabled === true}
        {...(action.state ? { selected: current } : {})}
        trailing={
          current ? <NdIcon name="checkmark" tintColorClassName="accent-nd-text" /> : undefined
        }
        chevron={opensMore}
        onPress={() =>
          opensMore
            ? props.onSubmenu(action)
            : props.onChoose(id, () => menu.onPressAction({ nativeEvent: { event: id } }))
        }
      />
    );
  };
  if (submenu !== null) return submenuOf(submenu)?.map(row);
  const parts = threadActionParts(menu.actions, {
    copy: gt({ context: "verb" })`Copy`,
    move: gt({ context: "verb, moves a thread to a group, a project or a machine" })`Move`,
    more: gt({ context: "menu that holds more thread actions" })`More`,
  });
  return parts.map((actions, index) => (
    <Fragment key={actions[0]?.id ?? index}>
      {index === 0 ? null : <View style={{ height: 14 }} />}
      {actions.map(row)}
    </Fragment>
  ));
}
