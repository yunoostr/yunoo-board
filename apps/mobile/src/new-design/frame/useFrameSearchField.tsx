import { useGT } from "gt-react-native";
import { useRef } from "react";
import { Keyboard, type TextInputInstance } from "react-native";

import { SearchField } from "../../components/ui/SearchField";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../../features/layout/workspace/WorkspaceTabsContext";
import { useHardwareKeyboardCommand } from "../../features/keyboard/hardwareKeyboardCommands";
import { useHardwareBack } from "../../lib/backHandler";
import type { FrameSearch } from "./PageHeader";

/** The search of one of the workspace's lists, in the header above it. */
export function useFrameSearchField(input: {
  readonly tab: "bots" | "issues" | "pullRequests";
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly placeholder: string;
  readonly accessibilityLabel?: string;
  /** The text a search is about to lose, or was submitted with. */
  readonly onSettle?: (value: string) => void;
}): FrameSearch {
  const gt = useGT();
  const { tab } = input;
  const workspace = useWorkspaceTabControls()!;
  const resting = useWorkspaceTabsSelector((state) => state.tabs[tab].searchMode === "resting");
  const inputRef = useRef<TextInputInstance>(null);
  const searching = resting === false || input.value !== "";
  const open = () => {
    // Where the list was, to put it back there once the search closes.
    workspace.dispatch({ type: "scroll", tab, offset: workspace.getScrollOffset(tab) });
    workspace.dispatch({ type: "search", tab });
    inputRef.current?.focus();
  };
  const close = () => {
    input.onSettle?.(input.value);
    Keyboard.dismiss();
    input.onChangeText("");
    workspace.cancelSearch(tab);
  };
  useHardwareKeyboardCommand("focusSearch", () => {
    open();
    return true;
  });
  useHardwareBack(searching, () => {
    if (Keyboard.isVisible()) Keyboard.dismiss();
    else close();
    return true;
  });
  const label = input.accessibilityLabel ?? input.placeholder;
  return {
    open: searching,
    label,
    onOpen: open,
    onClose: close,
    field: (
      <SearchField
        inputRef={inputRef}
        accessibilityLabel={label}
        clearAccessibilityLabel={gt`Clear search`}
        placeholder={input.placeholder}
        value={input.value}
        onChangeText={input.onChangeText}
        onSubmit={() => input.onSettle?.(input.value)}
        onClear={() => input.onSettle?.(input.value)}
      />
    ),
  };
}
