import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/models";
import { settlePromise } from "@yunoo/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type ContextMenuSource,
  type EnvironmentId,
  type ScopedProjectRef,
  type ScopedThreadRef,
  type ThreadGroup,
} from "@yunoo/contracts";
import { msg } from "gt-react";

import { m } from "../i18n/messages";
import { readLocalApi } from "../localApi";
import { readThreadShell } from "../state/entities";
import { readEnvironmentScope } from "../state/session";
import { threadTriagePermitted } from "../state/use-orchestration-command";
import type { ThreadGroupDestination } from "./Sidebar.logic";
import { buildThreadGroupMenuItems } from "./threadActionMenu.logic";
import { openThreadGroupDialog } from "./ThreadGroupDialog";
import { toastManager } from "./ui/toast";

type OperatedThread = { readonly environmentId: EnvironmentId };

export function canOperateThreads(threads: ReadonlyArray<OperatedThread>, triage = false): boolean {
  return threads.every((thread) =>
    triage
      ? threadTriagePermitted(thread.environmentId)
      : readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope),
  );
}

export function checkThreadOperations(
  threads: ReadonlyArray<OperatedThread>,
  triage = false,
): boolean {
  if (canOperateThreads(threads, triage)) return true;
  toastManager.add({
    type: "error",
    title: m(msg("Thread action unavailable")),
    description: m(msg("This connection cannot change one or more selected threads.")),
  });
  return false;
}

/** Opens the menu of a group's heading in a bot's threads, and runs what the user picks. */
export async function openThreadGroupMenu(input: {
  readonly group: ThreadGroup;
  /** The threads under the heading. */
  readonly threads: ReadonlyArray<
    Pick<EnvironmentThreadShell, "environmentId" | "id" | "settledOverride">
  >;
  readonly destinations: ReadonlyArray<ThreadGroupDestination>;
  readonly position: { readonly x: number; readonly y: number };
  readonly source: ContextMenuSource;
  readonly onSettle: (threadRefs: ReadonlyArray<ScopedThreadRef>) => void;
  readonly onUnsettle: (threadRefs: ReadonlyArray<ScopedThreadRef>) => void;
  readonly onNewThread: (projectRef: ScopedProjectRef) => void;
  /** Runs before the group's dialog opens. */
  readonly onEdit?: () => void;
}): Promise<void> {
  const api = readLocalApi();
  if (!api) return;
  const { group, threads, destinations } = input;
  const clicked = await settlePromise(() =>
    api.contextMenu.show(
      buildThreadGroupMenuItems({
        destinations,
        settled: threads.every((thread) => thread.settledOverride === "settled"),
        canEdit: canOperateThreads(threads),
        canSettle: canOperateThreads(threads, true),
      }),
      input.position,
      input.source,
    ),
  );
  if (clicked._tag === "Failure" || clicked.value === null) return;
  // Read again: threads can settle, join or leave while the menu is open.
  const current = threads.flatMap((member) => {
    const thread = readThreadShell(scopeThreadRef(member.environmentId, member.id));
    return thread?.group?.id === group.id ? [thread] : [];
  });
  switch (clicked.value) {
    case "settle":
    case "unsettle": {
      const settles = clicked.value === "settle";
      const targets = current.filter(
        (thread) => (thread.settledOverride === "settled") !== settles,
      );
      if (!checkThreadOperations(targets, true)) return;
      const refs = targets.map((thread) => scopeThreadRef(thread.environmentId, thread.id));
      if (settles) input.onSettle(refs);
      else input.onUnsettle(refs);
      return;
    }
    case "rename":
    case "dissolve":
      if (!checkThreadOperations(current)) return;
      input.onEdit?.();
      openThreadGroupDialog({
        kind: clicked.value,
        group: current[0]?.group ?? group,
        threads: current,
      });
      return;
    case "new-threads":
      return;
    default: {
      const destination = destinations[Number(clicked.value.slice("new-thread:".length))];
      if (destination) input.onNewThread(destination.projectRef);
    }
  }
}
