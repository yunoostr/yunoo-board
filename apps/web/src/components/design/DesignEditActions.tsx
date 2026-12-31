import { T, useGT } from "gt-react";
import {
  BringToFrontIcon,
  CircleDashedIcon,
  ClipboardPasteIcon,
  ComponentIcon,
  CopyIcon,
  CopyPlusIcon,
  EllipsisIcon,
  EyeIcon,
  EyeOffIcon,
  FrameIcon,
  GroupIcon,
  LockIcon,
  LockOpenIcon,
  type IconComponent,
  Redo2Icon,
  SendToBackIcon,
  Trash2Icon,
  Undo2Icon,
  UngroupIcon,
  UnlinkIcon,
} from "~/icons";
import { type RefObject, useSyncExternalStore } from "react";

import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { isMacPlatform } from "~/lib/utils";

import { lastCopied, subscribeCopied } from "./designClipboard";

const isMac = isMacPlatform(navigator.platform);
const shortcut = (key: string, more: "Shift" | "Alt" | null = null) => {
  const symbol = more === null ? "" : more === "Shift" ? "⇧" : "⌥";
  return isMac ? `${symbol}⌘${key}` : `Ctrl+${more === null ? "" : `${more}+`}${key}`;
};

/** What can be done with what is selected. */
export interface DesignActions {
  readonly canEdit: boolean;
  readonly hasSelection: boolean;
  /** Some of it is not locked. */
  readonly canChange: boolean;
  /** They can go into a group or a frame: the shapes of a combination cannot. */
  readonly canHold: boolean;
  readonly canUngroup: boolean;
  /** Undefined for a server that knows no mask. */
  readonly mask: { readonly isOn: boolean; readonly canTurn: boolean } | undefined;
  readonly isLocked: boolean;
  readonly isHidden: boolean;
  readonly onCopy: () => void;
  readonly onPaste: () => void;
  readonly onDuplicate: () => void;
  readonly onDelete: () => void;
  readonly onHold: (type: "group" | "frame") => void;
  readonly onUngroup: () => void;
  readonly onMask: () => void;
  /** Null for a server that has no components. */
  readonly onMakeComponent: (() => void) | null;
  readonly canMakeComponent: boolean;
  /** Null when no copy of a component is selected. */
  readonly onDetach: (() => void) | null;
  readonly onStack: (to: "front" | "back") => void;
  readonly onToggle: (setting: "locked" | "hidden") => void;
}

/** The same actions in the menu of a right click and in the one above the canvas. */
function ActionItems({ actions }: { readonly actions: DesignActions }) {
  const gt = useGT();
  const canPaste = useSyncExternalStore(subscribeCopied, () => lastCopied() !== null);
  const { canEdit, hasSelection, canChange, canHold, canUngroup, isLocked, isHidden } = actions;
  const copy = (
    <MenuItem disabled={!hasSelection} onClick={actions.onCopy}>
      <CopyIcon />
      <T>Copy</T>
      <MenuShortcut>{shortcut("C")}</MenuShortcut>
    </MenuItem>
  );
  if (!canEdit) return copy;
  return (
    <>
      <MenuItem disabled={!canChange || !canHold} onClick={() => actions.onHold("group")}>
        <GroupIcon />
        <T context="puts elements together">Group</T>
        <MenuShortcut>{shortcut("G")}</MenuShortcut>
      </MenuItem>
      <MenuItem disabled={!canUngroup} onClick={actions.onUngroup}>
        <UngroupIcon />
        <T context="takes elements out of their group">Ungroup</T>
        <MenuShortcut>{shortcut("G", "Shift")}</MenuShortcut>
      </MenuItem>
      <MenuItem disabled={!canChange || !canHold} onClick={() => actions.onHold("frame")}>
        <FrameIcon />
        <T>Put in a frame</T>
        <MenuShortcut>{shortcut("G", "Alt")}</MenuShortcut>
      </MenuItem>
      {actions.mask === undefined ? null : (
        <MenuItem disabled={!actions.mask.canTurn} onClick={actions.onMask}>
          <CircleDashedIcon />
          {actions.mask.isOn ? <T>Remove the mask</T> : <T>Use as a mask</T>}
          <MenuShortcut>{shortcut("M", "Alt")}</MenuShortcut>
        </MenuItem>
      )}
      {actions.onMakeComponent === null ? null : (
        <MenuItem disabled={!actions.canMakeComponent} onClick={actions.onMakeComponent}>
          <ComponentIcon />
          <T>Create a component</T>
          <MenuShortcut>{shortcut("K", "Alt")}</MenuShortcut>
        </MenuItem>
      )}
      {actions.onDetach === null ? null : (
        <MenuItem onClick={actions.onDetach}>
          <UnlinkIcon />
          {gt({ context: "a copy from its component" })`Detach`}
        </MenuItem>
      )}
      <MenuSeparator />
      {copy}
      <MenuItem disabled={!canPaste} onClick={actions.onPaste}>
        <ClipboardPasteIcon />
        <T>Paste</T>
        <MenuShortcut>{shortcut("V")}</MenuShortcut>
      </MenuItem>
      <MenuItem disabled={!hasSelection} onClick={actions.onDuplicate}>
        <CopyPlusIcon />
        <T>Duplicate</T>
        <MenuShortcut>{shortcut("D")}</MenuShortcut>
      </MenuItem>
      <MenuItem disabled={!canChange} onClick={() => actions.onStack("front")}>
        <BringToFrontIcon />
        <T>Bring to front</T>
        <MenuShortcut>]</MenuShortcut>
      </MenuItem>
      <MenuItem disabled={!canChange} onClick={() => actions.onStack("back")}>
        <SendToBackIcon />
        <T>Send to back</T>
        <MenuShortcut>[</MenuShortcut>
      </MenuItem>
      <MenuSeparator />
      <MenuItem disabled={!hasSelection} onClick={() => actions.onToggle("locked")}>
        {isLocked ? <LockOpenIcon /> : <LockIcon />}
        {isLocked
          ? gt({ context: "so an element can move again" })`Unlock`
          : gt({ context: "so an element cannot move" })`Lock`}
        <MenuShortcut>{shortcut("L", "Shift")}</MenuShortcut>
      </MenuItem>
      <MenuItem disabled={!hasSelection} onClick={() => actions.onToggle("hidden")}>
        {isHidden ? <EyeIcon /> : <EyeOffIcon />}
        {isHidden
          ? gt({ context: "an element that was hidden" })`Show`
          : gt({ context: "an element of a drawing" })`Hide`}
        <MenuShortcut>{shortcut("H", "Shift")}</MenuShortcut>
      </MenuItem>
      <MenuSeparator />
      <MenuItem variant="destructive" disabled={!canChange} onClick={actions.onDelete}>
        <Trash2Icon />
        <T>Delete</T>
        <MenuShortcut>{isMac ? "⌫" : gt({ context: "the key" })`Del`}</MenuShortcut>
      </MenuItem>
    </>
  );
}

/** Undo, redo, and what acts on the selected elements. */
export function DesignEditActions({
  canUndo,
  canRedo,
  onTurn,
  actions,
  isAdding,
  onAdding,
  focusAfter,
}: {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onTurn: (way: "undo" | "redo") => void;
  readonly actions: DesignActions;
  /** Each press adds to the selection: what Shift does, for a finger. */
  readonly isAdding: boolean;
  readonly onAdding: (isAdding: boolean) => void;
  readonly focusAfter: RefObject<HTMLDivElement | null>;
}) {
  const gt = useGT();
  const { canEdit } = actions;
  return (
    <>
      <TurnButton
        icon={Undo2Icon}
        label={gt({ context: "takes back the last change" })`Undo`}
        keys={shortcut("Z")}
        disabled={!canEdit || !canUndo}
        onClick={() => onTurn("undo")}
      />
      <TurnButton
        icon={Redo2Icon}
        label={gt({ context: "does again what was undone" })`Redo`}
        keys={isMac ? shortcut("Z", "Shift") : shortcut("Y")}
        disabled={!canEdit || !canRedo}
        onClick={() => onTurn("redo")}
      />
      <Menu>
        <MenuTrigger
          render={<Button size="icon-sm" variant="ghost-muted" aria-label={gt`More actions`} />}
        >
          <EllipsisIcon />
        </MenuTrigger>
        <MenuPopup align="start" finalFocus={focusAfter}>
          <MenuCheckboxItem checked={isAdding} onCheckedChange={onAdding} closeOnClick>
            <T>Select several</T>
          </MenuCheckboxItem>
          <MenuSeparator />
          <ActionItems actions={actions} />
        </MenuPopup>
      </Menu>
    </>
  );
}

export type DesignMenuPlace = Element | { readonly getBoundingClientRect: () => DOMRect };

/** The menu of a right click on the canvas. */
export function DesignContextMenu({
  at,
  actions,
  onClose,
  focusAfter,
}: {
  readonly at: DesignMenuPlace | null;
  readonly actions: DesignActions;
  readonly onClose: () => void;
  readonly focusAfter: RefObject<HTMLDivElement | null>;
}) {
  const gt = useGT();
  if (at === null) return null;
  return (
    <Menu open modal={false} onOpenChange={(open) => !open && onClose()}>
      <MenuPopup anchor={at} align="start" aria-label={gt`Actions`} finalFocus={focusAfter}>
        <ActionItems actions={actions} />
      </MenuPopup>
    </Menu>
  );
}

function TurnButton({
  icon: Icon,
  label,
  keys,
  disabled,
  onClick,
}: {
  readonly icon: IconComponent;
  readonly label: string;
  readonly keys: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        />
      }
      label={
        <span className="flex items-center gap-2">
          {label}
          <Kbd>{keys}</Kbd>
        </span>
      }
    >
      <Icon />
    </SharedTooltipTrigger>
  );
}
