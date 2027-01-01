import { PanelRightIcon, SquareTerminalIcon, Maximize2Icon, Minimize2Icon } from "~/icons";
import { useGT } from "gt-react";
import { memo, useRef } from "react";

import { requestWorkspaceContentFocus } from "~/lib/workspaceFocus";

import { FrameTools } from "../new-design/appFrameSlots";
import { PanelTool } from "../new-design/PanelTools";
import { preloadThreadTerminalDrawer } from "../PersistentThreadTerminals";
import { rightPanelChunk } from "./rightPanelChunk";

interface RightPanelToggleProps {
  available: boolean;
  open: boolean;
  shortcutLabel: string | null;
  unavailableLabel?: string;
  onToggle: () => void;
}

export const RightPanelToggle = memo(function RightPanelToggle({
  available,
  open,
  shortcutLabel,
  unavailableLabel,
  onToggle,
}: RightPanelToggleProps) {
  const gt = useGT();
  const closeFromPanelByPointer = useRef(false);
  const tooltip = available
    ? shortcutLabel
      ? gt`Toggle right panel (${{ shortcut: shortcutLabel }})`
      : gt`Toggle right panel`
    : (unavailableLabel ?? gt`Right panel is unavailable`);
  const notePress = () => {
    // The press moves focus onto this button, so read where it was first.
    closeFromPanelByPointer.current =
      open && document.activeElement?.closest('[data-workspace-area="panel"]') != null;
  };
  const toggle = (isPointerClick: boolean) => {
    const shouldFocusChat = isPointerClick && closeFromPanelByPointer.current;
    closeFromPanelByPointer.current = false;
    onToggle();
    if (shouldFocusChat) requestWorkspaceContentFocus();
  };

  return (
    <PanelTool
      label={gt`Toggle right panel`}
      tooltip={tooltip}
      aria-pressed={open}
      data-right-panel-toggle
      onPointerEnter={available ? rightPanelChunk.preload : undefined}
      onFocus={available ? rightPanelChunk.preload : undefined}
      onPointerDown={notePress}
      onClick={(event) => toggle(event.detail > 0)}
      disabled={!available}
    >
      <PanelRightIcon />
    </PanelTool>
  );
});

/** A thread's controls at the window's top right: its terminal and its right panel. */
export const PanelLayoutControls = memo(function PanelLayoutControls({
  terminalAvailable,
  terminalOpen,
  terminalShortcutLabel,
  onToggleTerminal,
  rightPanelAvailable,
  rightPanelOpen,
  rightPanelShortcutLabel,
  onToggleRightPanel,
}: {
  terminalAvailable: boolean;
  terminalOpen: boolean;
  terminalShortcutLabel: string | null;
  onToggleTerminal: () => void;
  rightPanelAvailable: boolean;
  rightPanelOpen: boolean;
  rightPanelShortcutLabel: string | null;
  onToggleRightPanel: () => void;
}) {
  const gt = useGT();
  const terminalLabel = terminalAvailable
    ? terminalShortcutLabel
      ? gt`Toggle terminal drawer (${{ shortcut: terminalShortcutLabel }})`
      : gt`Toggle terminal drawer`
    : gt`Terminal drawer is unavailable`;

  return (
    <FrameTools>
      <div
        className="flex h-full shrink-0 items-center gap-1 [-webkit-app-region:no-drag]"
        data-workspace-titlebar-controls
      >
        <PanelTool
          label={gt`Toggle terminal drawer`}
          tooltip={terminalLabel}
          aria-pressed={terminalOpen}
          onPointerEnter={terminalAvailable ? preloadThreadTerminalDrawer : undefined}
          onFocus={terminalAvailable ? preloadThreadTerminalDrawer : undefined}
          onClick={onToggleTerminal}
          disabled={!terminalAvailable}
        >
          <SquareTerminalIcon />
        </PanelTool>
        <RightPanelToggle
          available={rightPanelAvailable}
          open={rightPanelOpen}
          shortcutLabel={rightPanelShortcutLabel}
          onToggle={onToggleRightPanel}
        />
      </div>
    </FrameTools>
  );
});

export const RightPanelMaximizeControl = memo(function RightPanelMaximizeControl({
  maximized,
  onToggle,
  shortcutLabel,
}: {
  maximized: boolean;
  onToggle: () => void;
  shortcutLabel: string | null;
}) {
  const gt = useGT();
  const label = maximized ? gt`Restore panel size` : gt`Maximize panel`;
  const tooltipLabel = shortcutLabel
    ? maximized
      ? gt`Restore panel size (${{ shortcut: shortcutLabel }})`
      : gt`Maximize panel (${{ shortcut: shortcutLabel }})`
    : label;

  return (
    <PanelTool label={label} tooltip={tooltipLabel} aria-pressed={maximized} onClick={onToggle}>
      {maximized ? <Minimize2Icon /> : <Maximize2Icon />}
    </PanelTool>
  );
});
