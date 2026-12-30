import { useGT } from "gt-react";
import {
  EllipsisIcon,
  PlusIcon,
  SquareSplitHorizontalIcon,
  SquareSplitVerticalIcon,
  SquareTerminalIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";

import { cn } from "~/lib/utils";

import type { ThreadTerminalGroup } from "../../types";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { PanelTabCloseButton } from "../ui/panel-tab-close-button";
import { PanelHeader } from "./Panel";
import { PANEL_TOOL_CLASS, PanelTool, panelTabClass } from "./PanelTools";

function keepInView(tab: HTMLElement | null) {
  const list = tab?.parentElement;
  if (!tab || !list) return;
  const start = tab.offsetLeft - list.offsetLeft;
  if (start < list.scrollLeft) list.scrollLeft = start;
  else if (start + tab.offsetWidth > list.scrollLeft + list.clientWidth) {
    list.scrollLeft = start + tab.offsetWidth - list.clientWidth;
  }
}

/** The row on top of the terminal panel: one tab per terminal, then what acts on them. */
export function TerminalTabs(props: {
  readonly groups: readonly ThreadTerminalGroup[];
  readonly activeTerminalId: string;
  readonly labelById: ReadonlyMap<string, string>;
  readonly canOperate: boolean;
  readonly canSplit: boolean;
  /** Action names, each with its shortcut when it has one. */
  readonly labels: {
    readonly new: string;
    readonly split: string;
    readonly splitVertical: string;
    readonly close: string;
  };
  readonly onSelect: (terminalId: string) => void;
  readonly onClose: (terminalId: string) => void;
  readonly onNew: () => void;
  readonly onSplit: () => void;
  readonly onSplitVertical: () => void;
  readonly onHide: () => void;
}) {
  const gt = useGT();
  const hasTerminal = props.groups.length > 0;
  return (
    <PanelHeader>
      <div
        role="group"
        aria-label={gt`Terminals`}
        className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
      >
        {props.groups.flatMap((group) =>
          group.terminalIds.map((terminalId) => {
            const active = terminalId === props.activeTerminalId;
            const label = props.labelById.get(terminalId) ?? gt`Terminal`;
            // Terminals shown together carry the way they are split.
            const Icon =
              group.terminalIds.length === 1
                ? SquareTerminalIcon
                : group.splitDirection === "vertical"
                  ? SquareSplitVerticalIcon
                  : SquareSplitHorizontalIcon;
            return (
              <div
                key={terminalId}
                ref={active ? keepInView : undefined}
                className={cn(
                  "group/tab relative flex max-w-48 shrink-0 items-center gap-1 pr-2 pl-1.5",
                  panelTabClass({ active }),
                )}
              >
                {props.canOperate ? (
                  <PanelTabCloseButton
                    label={gt`Close ${{ terminal: label }}`}
                    onClick={() => props.onClose(terminalId)}
                  >
                    <Icon className="size-3.5 shrink-0" />
                  </PanelTabCloseButton>
                ) : (
                  <Icon className="size-3.5 shrink-0" />
                )}
                <button
                  type="button"
                  aria-pressed={active}
                  className="flex min-w-0 cursor-pointer items-center self-stretch rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  onClick={() => props.onSelect(terminalId)}
                >
                  <span className="truncate">{label}</span>
                </button>
              </div>
            );
          }),
        )}
      </div>
      <PanelTool label={props.labels.new} disabled={!props.canOperate} onClick={props.onNew}>
        <PlusIcon />
      </PanelTool>
      <span className="flex-1" />
      {hasTerminal && props.canOperate ? (
        <Menu>
          <MenuTrigger
            render={
              <button
                type="button"
                aria-label={gt`More terminal actions`}
                className={PANEL_TOOL_CLASS}
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end" side="bottom">
            <MenuItem disabled={!props.canSplit} onClick={props.onSplit}>
              <SquareSplitHorizontalIcon />
              <MenuItemLabel>{props.labels.split}</MenuItemLabel>
            </MenuItem>
            <MenuItem disabled={!props.canSplit} onClick={props.onSplitVertical}>
              <SquareSplitVerticalIcon />
              <MenuItemLabel>{props.labels.splitVertical}</MenuItemLabel>
            </MenuItem>
            <MenuSeparator />
            <MenuItem onClick={() => props.onClose(props.activeTerminalId)}>
              <Trash2Icon />
              <MenuItemLabel>{props.labels.close}</MenuItemLabel>
            </MenuItem>
          </MenuPopup>
        </Menu>
      ) : null}
      <PanelTool label={gt`Hide the terminal`} onClick={props.onHide}>
        <XIcon />
      </PanelTool>
    </PanelHeader>
  );
}
