import { Fragment } from "react";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { isAppSymbolName } from "../../components/ui/AppSymbol";
import { ChatSheet, ChatSheetGap, ChatSheetTitle } from "../chat/ChatSheet";
import { useCloseChatSheet } from "../chat/chatContext";
import { NdIcon } from "../NdIcon";
import { NdRow } from "../NdRow";

export type MenuLeaf = Exclude<AppBarMenuItem, { readonly items: ReadonlyArray<AppBarMenuItem> }>;

/** What the « … » of a tool opens: the actions its menu has today, in groups. Mounted while open. */
export function MenuItemsSheet(props: {
  readonly title: string;
  readonly groups: ReadonlyArray<ReadonlyArray<MenuLeaf>>;
  readonly onClosed: () => void;
}) {
  const groups = props.groups.filter((group) => group.length > 0);
  return (
    <ChatSheet onClosed={props.onClosed}>
      <ChatSheetTitle title={props.title} />
      {groups.map((group, index) => (
        <Fragment key={group[0]?.id}>
          {index === 0 ? null : <ChatSheetGap />}
          {group.map((item) => (
            <MenuRow key={item.id} item={item} />
          ))}
        </Fragment>
      ))}
    </ChatSheet>
  );
}

function MenuRow({ item }: { readonly item: MenuLeaf }) {
  const close = useCloseChatSheet();
  return (
    <NdRow
      icon={item.icon !== undefined && isAppSymbolName(item.icon) ? item.icon : undefined}
      title={item.title}
      subtitle={item.subtitle || undefined}
      disabled={item.disabled}
      selected={item.selected}
      trailing={item.selected ? <SelectedMark /> : undefined}
      onPress={() => close(item.onPress)}
    />
  );
}

/** At the end of the row that is the current choice. */
export const SelectedMark = () => <NdIcon name="checkmark" size={20} />;
