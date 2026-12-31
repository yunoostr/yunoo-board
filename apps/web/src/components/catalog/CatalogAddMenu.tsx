import { ChevronDownIcon } from "lucide-react";
import type { ReactElement, ReactNode } from "react";

import { Button } from "../ui/button";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";

export interface CatalogAddItem {
  readonly id: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly onSelect: () => void;
}

/** "Add" and its menu, in groups split by a rule; a group with nothing in it does not show. */
export function CatalogAddMenu(props: {
  readonly label: string;
  readonly groups: ReadonlyArray<ReadonlyArray<CatalogAddItem>>;
  /** In place of the page's own button. */
  readonly trigger?: ReactElement;
}) {
  const groups = props.groups.filter((group) => group.length > 0);
  if (groups.length === 0) return null;
  return (
    <Menu>
      {props.trigger === undefined ? (
        <MenuTrigger render={<Button size="lg" />}>
          {props.label}
          <ChevronDownIcon />
        </MenuTrigger>
      ) : (
        <MenuTrigger render={props.trigger} />
      )}
      <MenuPopup align="end">
        {groups.map((group, index) => (
          <div key={group[0]?.id}>
            {index === 0 ? null : <MenuSeparator />}
            {group.map((item) => (
              <MenuItem key={item.id} onClick={item.onSelect}>
                {item.icon}
                <MenuItemLabel>{item.label}</MenuItemLabel>
              </MenuItem>
            ))}
          </div>
        ))}
      </MenuPopup>
    </Menu>
  );
}
