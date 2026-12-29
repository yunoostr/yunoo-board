import { T, useGT } from "gt-react";
import {
  ClipboardPasteIcon,
  CopyIcon,
  EllipsisIcon,
  type LucideIcon,
  Redo2Icon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import { type RefObject, useSyncExternalStore } from "react";

import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import {
  Menu,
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
const shortcut = (key: string, shift = false) =>
  isMac ? `${shift ? "⇧" : ""}⌘${key}` : `Ctrl+${shift ? "Shift+" : ""}${key}`;

/** Undo, redo, and what acts on the selected element. */
export function DesignEditActions({
  canUndo,
  canRedo,
  onTurn,
  canEdit,
  canCopy,
  canDelete,
  onCopy,
  onPaste,
  onDelete,
  focusAfter,
}: {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onTurn: (way: "undo" | "redo") => void;
  readonly canEdit: boolean;
  readonly canCopy: boolean;
  readonly canDelete: boolean;
  readonly onCopy: () => void;
  readonly onPaste: () => void;
  readonly onDelete: () => void;
  readonly focusAfter: RefObject<HTMLDivElement | null>;
}) {
  const gt = useGT();
  const canPaste = useSyncExternalStore(subscribeCopied, () => lastCopied() !== null);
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
        keys={isMac ? shortcut("Z", true) : shortcut("Y")}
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
          <MenuItem disabled={!canCopy} onClick={onCopy}>
            <CopyIcon />
            <T>Copy</T>
            <MenuShortcut>{shortcut("C")}</MenuShortcut>
          </MenuItem>
          <MenuItem disabled={!canEdit || !canPaste} onClick={onPaste}>
            <ClipboardPasteIcon />
            <T>Paste</T>
            <MenuShortcut>{shortcut("V")}</MenuShortcut>
          </MenuItem>
          <MenuSeparator />
          <MenuItem variant="destructive" disabled={!canDelete} onClick={onDelete}>
            <Trash2Icon />
            <T>Delete</T>
            <MenuShortcut>{isMac ? "⌫" : gt({ context: "the key" })`Del`}</MenuShortcut>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </>
  );
}

function TurnButton({
  icon: Icon,
  label,
  keys,
  disabled,
  onClick,
}: {
  readonly icon: LucideIcon;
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
