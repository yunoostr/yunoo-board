import { useAtomMount, useAtomValue } from "@effect/atom-react";
import {
  deriveThreadSubagentsOverview,
  type ThreadSubagentOverviewRow,
} from "@yunoo/client-runtime/state/thread-subagents";
import { isOrchestrationV2WorkActive, type EnvironmentId, type ThreadId } from "@yunoo/contracts";
import { deriveSubagentElapsedMs } from "@yunoo/shared/orchestrationTiming";
import { formatDuration } from "@yunoo/shared/orchestrationTimingCopy";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { useMessages } from "gt-react-native";

import { useLinkedThreadReach } from "../../state/linkedThread";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadFamilies,
} from "../../state/threads";
import { useVisibleSecondClock } from "./use-visible-second-clock";

export type AgentsTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

const NO_FAMILY_MOUNT_ATOM = Atom.make(null).pipe(
  Atom.withLabel("mobile-thread-family-mount:empty"),
);

export function useMountThreadFamily(target: AgentsTarget | null, scope: "badge" | "sheet"): void {
  useAtomMount(
    target === null
      ? NO_FAMILY_MOUNT_ATOM
      : threadFamilies.mountAtom(target.environmentId, target.threadId, scope),
  );
}

/** Every agent of a thread, and what each one needs to open. */
export function useThreadSubagentsOverview(target: AgentsTarget) {
  const messages = useMessages();
  useMountThreadFamily(target, "sheet");
  const subagentsSource = useAtomValue(environmentThreadDetails.subagentsSourceAtom(target));
  const descendantShells = useAtomValue(environmentThreadShells.descendantSubagentsAtom(target));
  const overview = deriveThreadSubagentsOverview({
    currentThreadId: target.threadId,
    projection: subagentsSource,
    shells: descendantShells,
    resolve: messages,
  });
  const reachSubagents = [
    ...overview.rows.flatMap((row) => (row.subagent === null ? [] : [row.subagent])),
    ...[...overview.workflowMemberDescendants.values()].flatMap((descendants) =>
      descendants.flatMap((row) => (row.subagent === null ? [] : [row.subagent])),
    ),
  ];
  return { overview, reach: useLinkedThreadReach(target.environmentId, reachSubagents) };
}

export function useSubagentElapsed(
  timing: Pick<ThreadSubagentOverviewRow, "status" | "startedAt" | "completedAt">,
  tickSeconds: boolean,
): string | null {
  const running = isOrchestrationV2WorkActive(timing.status);
  const nowMs = useVisibleSecondClock(tickSeconds && running);
  const messages = useMessages();
  const elapsedMs = deriveSubagentElapsedMs(
    {
      status: timing.status,
      startedAt: timing.startedAt === null ? null : DateTime.formatIso(timing.startedAt),
      completedAt: timing.completedAt === null ? null : DateTime.formatIso(timing.completedAt),
    },
    nowMs,
  );
  return elapsedMs === null || elapsedMs === 0 ? null : formatDuration(elapsedMs, messages);
}
