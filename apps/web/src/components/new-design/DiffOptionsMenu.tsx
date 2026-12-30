import { useGT } from "gt-react";
import { EllipsisIcon } from "lucide-react";

import { RefreshIcon } from "~/components/ui/refresh-icon";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { PANEL_TOOL_CLASS } from "./PanelTools";

interface Choice {
  readonly value: boolean;
  readonly onChange: (value: boolean) => void;
}

/** How the changes of a thread show, in one menu: the row above them is for what they compare. */
export function DiffOptionsMenu({
  split,
  wrap,
  hideWhitespace,
  hideTests,
  onRefresh,
  refreshing,
}: {
  readonly split: Choice;
  readonly wrap: Choice;
  readonly hideWhitespace: Choice;
  /** Null when no test file changed. */
  readonly hideTests: Choice | null;
  /** Null when these changes cannot be read again. */
  readonly onRefresh: (() => void) | null;
  /** The menu closes on a refresh, so its button is what shows that one is running. */
  readonly refreshing: boolean;
}) {
  const gt = useGT();
  const item = (label: string, choice: Choice) => (
    <MenuCheckboxItem checked={choice.value} onCheckedChange={choice.onChange}>
      {label}
    </MenuCheckboxItem>
  );
  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            aria-label={gt`Diff options`}
            aria-busy={refreshing}
            className={PANEL_TOOL_CLASS}
          />
        }
      >
        {refreshing ? <RefreshIcon refreshing /> : <EllipsisIcon aria-hidden />}
      </MenuTrigger>
      <MenuPopup align="end">
        {item(gt`Split diff view`, split)}
        {item(gt`Wrap lines`, wrap)}
        {item(gt`Hide whitespace changes`, hideWhitespace)}
        {hideTests === null ? null : item(gt`Hide test files`, hideTests)}
        {onRefresh === null ? null : (
          <>
            <MenuSeparator />
            <MenuItem onClick={onRefresh}>
              {refreshing ? gt`Refreshing diff…` : gt`Refresh diff`}
            </MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}
