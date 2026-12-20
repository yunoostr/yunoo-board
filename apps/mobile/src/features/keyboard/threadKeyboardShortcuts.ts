import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { THREAD_JUMP_KEYBINDING_COMMANDS } from "@yunoo/contracts";

import type { PendingNewTask } from "../../state/pending-new-tasks-model";
import type { ThreadListV2ListItem } from "../threads/threadListV2";
import {
  useHardwareKeyboardCommand,
  type HardwareKeyboardCommand,
} from "./hardwareKeyboardCommands";

type ThreadShortcutListItem = ThreadListV2ListItem | { readonly type: "v2-show-more" };

export function threadJumpIndex(command: HardwareKeyboardCommand) {
  return THREAD_JUMP_KEYBINDING_COMMANDS.findIndex((candidate) => candidate === command);
}

/** The thread or pending task a jump shortcut points at, counting `targets` in list order. */
export function jumpTarget<Target>(
  targets: ReadonlyArray<Target>,
  command: HardwareKeyboardCommand,
) {
  const index = threadJumpIndex(command);
  return index < 0 ? null : (targets[index] ?? null);
}

type JumpableItem = Extract<ThreadShortcutListItem, { readonly type: "v2-thread" | "v2-pending" }>;

const isJumpable = (item: ThreadShortcutListItem): item is JumpableItem =>
  item.type === "v2-thread" || item.type === "v2-pending";

export function threadJumpTarget(
  items: ReadonlyArray<ThreadShortcutListItem>,
  command: HardwareKeyboardCommand,
) {
  return jumpTarget(items.filter(isJumpable), command);
}

/** Jumps to the n-th target of a list with the thread jump shortcuts. */
export function useJumpShortcuts<Target>(
  targets: ReadonlyArray<Target>,
  onJump: (target: Target) => void,
  enabled = true,
) {
  useHardwareKeyboardCommand(
    THREAD_JUMP_KEYBINDING_COMMANDS,
    (command) => {
      const target = jumpTarget(targets, command);
      if (target !== null) onJump(target);
      return true;
    },
    enabled,
  );
}

export function useThreadJumpShortcuts(
  items: ReadonlyArray<ThreadShortcutListItem>,
  onSelectThread: (thread: EnvironmentThreadShell) => void,
  onSelectPendingTask: (pendingTask: PendingNewTask) => void,
) {
  useJumpShortcuts(items.filter(isJumpable), (target) => {
    if (target.type === "v2-thread") onSelectThread(target.item.thread);
    else onSelectPendingTask(target.pendingTask);
  });
}
