import { T, useGT } from "gt-react";
import {
  AtSignIcon,
  BookmarkIcon,
  CameraIcon,
  FileIcon,
  FolderIcon,
  PaperclipIcon,
  PlusIcon,
  ShapesIcon,
  SlashIcon,
  TargetIcon,
} from "lucide-react";
import { useId, useRef } from "react";

import { canCaptureScreenshot, captureScreenshot } from "~/lib/captureScreenshot";
import {
  Menu,
  MenuItem,
  MenuItemDetail,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { useComposerMenuProps } from "./composerEventScope";

/** What each character opens in the message field; the menu types it for the person. */
export type ComposerTriggerCharacter = "@" | "/" | "$";

/**
 * Everything that can go in a message, behind the "+" of the new design's message field. The parts
 * a message cannot take right now are left out.
 */
export function ComposerAddMenu(props: {
  readonly disabled: boolean;
  /** Absent when this message takes no attachment. */
  readonly attach: {
    readonly openPicker: () => void;
    /** Present when a folder on this computer can be attached. */
    readonly pickFolder: (() => void) | undefined;
    readonly addFiles: (files: File[]) => void;
  } | null;
  /** Absent while the field answers a question, where these characters are plain text. */
  readonly onInsertTrigger: ((character: ComposerTriggerCharacter) => void) | null;
  /** Absent when the agent has no goals. */
  readonly onStartGoal: (() => void) | null;
  readonly stashCount: number;
  readonly onOpenStash: () => void;
}) {
  const gt = useGT();
  const stashMarkId = useId();
  const menuProps = useComposerMenuProps();
  // The picked item places the caret itself; the menu's own focus return would move it to the end.
  const keepsCaretRef = useRef(false);
  const { attach, onInsertTrigger, onStartGoal } = props;
  const hasStash = props.stashCount > 0;
  // A question that only takes one of its answers leaves nothing to add.
  const isEmpty = attach === null && onInsertTrigger === null && !hasStash;
  const placeCaret = (action: () => void) => () => {
    keepsCaretRef.current = true;
    action();
  };

  const takeScreenshot = async (addFiles: (files: File[]) => void) => {
    try {
      const file = await captureScreenshot(`${gt`Screenshot`}.png`);
      if (file !== null) addFiles([file]);
    } catch {
      toastManager.add({ type: "error", title: gt`Could not take a screenshot` });
    }
  };

  return (
    <Menu
      onOpenChange={(open) => {
        if (open) keepsCaretRef.current = false;
      }}
    >
      <SharedTooltipTrigger
        render={
          <MenuTrigger
            render={
              <button
                type="button"
                disabled={props.disabled || isEmpty}
                aria-label={gt`Add to the message`}
                aria-describedby={hasStash ? stashMarkId : undefined}
                className="relative flex size-6.5 shrink-0 cursor-pointer items-center justify-center rounded-nd-control border border-transparent text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-64 data-popup-open:border-nd-line-selected data-popup-open:bg-nd-control data-popup-open:text-nd-text"
              />
            }
          />
        }
        label={<T>Attach, commands and skills</T>}
      >
        <PlusIcon className="size-4" />
        {hasStash ? (
          <span id={stashMarkId} className="absolute end-1 top-1 size-1.5 rounded-full bg-nd-text">
            <span className="sr-only">
              <T>Stashed messages</T>
            </span>
          </span>
        ) : null}
      </SharedTooltipTrigger>
      <MenuPopup
        side="top"
        align="start"
        // Clear of the field's edge.
        sideOffset={14}
        alignOffset={-4}
        className="w-66"
        {...menuProps}
        finalFocus={() => (keepsCaretRef.current ? false : (menuProps.finalFocus?.() ?? true))}
      >
        {attach === null ? null : (
          <>
            {attach.pickFolder === undefined ? (
              <MenuItem onClick={attach.openPicker}>
                <PaperclipIcon />
                <T>File or image</T>
              </MenuItem>
            ) : (
              <MenuSub>
                <MenuSubTrigger>
                  <PaperclipIcon />
                  <T>File, image or folder</T>
                </MenuSubTrigger>
                <MenuSubPopup {...menuProps}>
                  <MenuItem onClick={attach.openPicker}>
                    <FileIcon />
                    <T context="attach menu item, opens a file picker">Files…</T>
                  </MenuItem>
                  <MenuItem onClick={attach.pickFolder}>
                    <FolderIcon />
                    <T context="attach menu item, opens a folder picker">Folder…</T>
                  </MenuItem>
                </MenuSubPopup>
              </MenuSub>
            )}
            {canCaptureScreenshot() ? (
              <MenuItem onClick={() => void takeScreenshot(attach.addFiles)}>
                <CameraIcon />
                <T>Screenshot</T>
              </MenuItem>
            ) : null}
          </>
        )}
        {attach !== null && onInsertTrigger !== null ? <MenuSeparator /> : null}
        {onInsertTrigger === null ? null : (
          <>
            <MenuItem onClick={placeCaret(() => onInsertTrigger("@"))}>
              <AtSignIcon />
              <T>Bot, file or thread</T>
              <MenuShortcut>@</MenuShortcut>
            </MenuItem>
            <MenuItem onClick={placeCaret(() => onInsertTrigger("/"))}>
              <SlashIcon />
              <T context="menu item, inserts a slash command">Command</T>
              <MenuShortcut>/</MenuShortcut>
            </MenuItem>
            <MenuItem onClick={placeCaret(() => onInsertTrigger("$"))}>
              <ShapesIcon />
              <T context="menu item, inserts an agent skill">Skill</T>
              <MenuShortcut>$</MenuShortcut>
            </MenuItem>
            {onStartGoal === null ? null : (
              <MenuItem onClick={placeCaret(onStartGoal)}>
                <TargetIcon />
                <T>Goal to reach</T>
              </MenuItem>
            )}
          </>
        )}
        {hasStash ? (
          <>
            {attach === null && onInsertTrigger === null ? null : <MenuSeparator />}
            <MenuItem onClick={placeCaret(props.onOpenStash)}>
              <BookmarkIcon />
              <T>Stashed messages</T>
              <MenuItemDetail>{props.stashCount}</MenuItemDetail>
            </MenuItem>
          </>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}
