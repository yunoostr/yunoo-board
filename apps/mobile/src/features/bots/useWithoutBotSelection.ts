import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import type { ThreadSelectionState } from "@yunoo/client-runtime/state/thread-selection";

import { threadListEnvironmentsAtom } from "../../state/presentation";
import { threadRowPermissionsAtom } from "../../state/thread-row-permissions-atom";
import { useQueuedThreadKeys } from "../../state/use-thread-outbox";
import {
  type BulkThreadListHandlers,
  useThreadListSelection,
} from "../threads/ThreadListSelectionBar";
import { useThreadListV2SnoozePresets } from "../threads/useThreadListV2";
import type { WithoutBotRowSelection } from "./useWithoutBotRows";

/** The multi-select of the old thread list, over the threads without a bot: rows, bar and state. */
export function useWithoutBotSelection(input: {
  readonly selection: ThreadSelectionState;
  readonly onSelectionChange: (
    next: ThreadSelectionState | ((current: ThreadSelectionState) => ThreadSelectionState),
  ) => void;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly visible: boolean;
  readonly now: number;
  readonly actions: BulkThreadListHandlers;
  readonly closeOpenSwipe: () => void;
}) {
  const nowIso = new Date(input.now).toISOString();
  const listEnvironments = useAtomValue(threadListEnvironmentsAtom);
  const rowPermissionsByEnvironmentId = useAtomValue(threadRowPermissionsAtom);
  const queuedThreadKeys = useQueuedThreadKeys();
  const { presetsByEnvironment } = useThreadListV2SnoozePresets(
    listEnvironments.snoozePresetsByEnvironmentId,
    nowIso,
  );
  const {
    selectionMode,
    selectedThreadKeys,
    startSelection,
    toggleSelection,
    cancelSelection,
    selectionBar,
  } = useThreadListSelection({
    selection: input.selection,
    onSelectionChange: input.onSelectionChange,
    visibleThreads: input.threads,
    active: input.visible,
    now: nowIso,
    listEnvironments,
    rowPermissionsByEnvironmentId,
    resolvedSnoozePresets: presetsByEnvironment,
    queuedThreadKeys,
    actions: input.actions,
    onBeforeEnterSelection: input.closeOpenSwipe,
  });
  const rows: WithoutBotRowSelection = {
    mode: selectionMode,
    selectedKeys: selectedThreadKeys,
    start: startSelection,
    toggle: toggleSelection,
  };
  return { rows, selectionMode, startSelection, cancelSelection, selectionBar };
}
