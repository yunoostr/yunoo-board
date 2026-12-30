import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { effectiveSnoozed } from "@yunoo/client-runtime/state/thread-settled";
import { useGT } from "gt-react-native";
import type { ReactElement, ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { cn } from "../../lib/cn";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import { useProjects } from "../../state/entities";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import {
  DEFAULT_THREAD_ROW_PERMISSIONS,
  type ThreadRowPermissions,
} from "../../state/thread-row-permissions";
import { threadRowPermissionsAtom } from "../../state/thread-row-permissions-atom";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";
import { useThreadRowLayout } from "../threads/thread-row-layout";
import { ThreadListV2Row, type ThreadRowMenu } from "../threads/thread-list-v2-items";
import type { ThreadRowBodyInput } from "../threads/thread-row-body-input";
import type { ThreadGroupActions } from "../threads/useThreadGroupActions";
import { useThreadRowProviderInstanceResolver } from "../threads/thread-provider-instance";
import { resolveThreadListV2WokeAt } from "../threads/threadListV2";
import { formatBotTime } from "@yunoo/client-runtime/state/botStatus";
import { standsForNoProject } from "./bots-list.logic";
import { useThreadRowActions, useThreadRowSelection } from "./useWithoutBotRows";

/** What a row's face needs besides the thread, worked out once for the swipe actions and the menu. */
export interface ThreadGestureRowInfo {
  readonly time: string;
  readonly projectTitle: string | null;
  /** The thread has no project, whatever the title above says. */
  readonly withoutProject: boolean;
  readonly environmentLabel: string | null;
  readonly snoozed: boolean;
  readonly settled: boolean;
  /** Woken from a snooze, which reads as unread. */
  readonly woke: boolean;
}

export function useTimeText(at: string | null, now: number) {
  const gt = useGT();
  const locale = useFormattingLocale();
  return at === null
    ? ""
    : formatBotTime({
        at,
        now,
        locale,
        yesterday: gt({ context: "the day before today, in a list" })`Yesterday`,
      });
}

/** From here on the time goes under the title: next to it, it would leave the title a few letters. */
const LARGE_TEXT_SCALE = 1.5;

/** The title's line at the text size on screen, for what stands before the title. */
export function useTitleLine() {
  const { fontScale } = useWindowDimensions();
  const { lineHeight } = useScaledTextRole("headline");
  const height = lineHeight * fontScale;
  return {
    height,
    /** 18 at the default text size, and it stops growing where it would take the title's place. */
    dotSize: Math.min(36, (height * 18) / 23),
    largeText: fontScale >= LARGE_TEXT_SCALE,
  };
}

/** What stands before the title, centred on its first line at any text size. */
export function TitleLineSlot(props: { readonly children: ReactNode }) {
  const { height } = useTitleLine();
  return (
    <View className="shrink-0 justify-center" style={{ height }}>
      {props.children}
    </View>
  );
}

/** The round check of a row while threads are being selected. */
export function SelectionCheckbox(props: { readonly checked: boolean }) {
  return (
    <View
      pointerEvents="none"
      className={cn(
        "size-[22px] items-center justify-center rounded-full border-[1.75px]",
        props.checked ? "border-primary bg-primary" : "border-secondary-border bg-transparent",
      )}
    >
      {props.checked ? (
        <SymbolView
          name="checkmark"
          size={12}
          tintColorClassName="accent-primary-foreground"
          type="monochrome"
          weight="bold"
        />
      ) : null}
    </View>
  );
}

/**
 * One thread with the swipe actions, the long-press menu and the multi-select of the thread
 * list; `renderBody` draws the face. Needs the providers of the list around it.
 */
export function ThreadGestureRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly now: number;
  /** When the row says it last moved, as an ISO date. */
  readonly timeAt: string;
  readonly showEnvironment: boolean;
  /** What says where the thread is in place of its environment. */
  readonly place?: string | null;
  /** A thread started from here belongs to no bot, so the menu does not offer one on this branch. */
  readonly hideNewThreadOnBranch?: boolean;
  /** Set by a list that shows thread groups: the menu then moves the thread between them. */
  readonly groupActions?: ThreadGroupActions | null;
  /** The thread open next to the list (a wide screen), whose row is highlighted. */
  readonly selected?: boolean;
  /** Opens the thread; the list's own when absent. */
  readonly onSelectThread?: (thread: EnvironmentThreadShell) => void;
  /** What a screen reader says for the row, given its state; the thread list's own when absent. */
  readonly accessibilityLabel?: (info: ThreadGestureRowInfo) => string;
  /** The name of the dot before the title, for a row that keeps the thread list's own label. */
  readonly dotLabel?: string;
  /** Draws the thread's menu alone, in place of the row. */
  readonly renderMenu?: (menu: ThreadRowMenu) => ReactElement;
  readonly renderBody?: (input: ThreadRowBodyInput, info: ThreadGestureRowInfo) => ReactElement;
}) {
  const { thread, now, renderBody } = props;
  const actions = useThreadRowActions();
  const selection = useThreadRowSelection();
  const rowLayout = useThreadRowLayout();
  const environments = useAtomValue(threadListEnvironmentsAtom);
  const permissions: ThreadRowPermissions =
    useAtomValue(threadRowPermissionsAtom).get(thread.environmentId) ??
    DEFAULT_THREAD_ROW_PERMISSIONS;
  const resolveProviderInstance = useThreadRowProviderInstanceResolver(
    environments.providersByEnvironmentId,
  );
  const projects = useProjects();
  const project =
    projects.find(
      (candidate) =>
        scopedProjectKey(candidate.environmentId, candidate.id) ===
        scopedProjectKey(thread.environmentId, thread.projectId),
    ) ?? null;
  const nowIso = new Date(now).toISOString();
  const snoozed =
    environments.snoozeEnvironmentIds.has(thread.environmentId) &&
    effectiveSnoozed(thread, { now: nowIso });
  const settled =
    environments.settlementEnvironmentIds.has(thread.environmentId) &&
    thread.settledOverride === "settled";
  const time = useTimeText(props.timeAt, now);
  const woke = !snoozed && !settled && resolveThreadListV2WokeAt(thread, { now: nowIso }) !== null;
  const labels = useSavedEnvironmentLabels();
  const environmentLabel =
    props.place ?? (props.showEnvironment ? (labels.get(thread.environmentId) ?? null) : null);
  const info: ThreadGestureRowInfo = {
    time,
    projectTitle: project?.title ?? null,
    withoutProject: project !== null && standsForNoProject(project),
    environmentLabel,
    snoozed,
    settled,
    woke,
  };
  return (
    <ThreadListV2Row
      thread={thread}
      variant={snoozed || settled ? "slim" : "card"}
      snoozed={snoozed}
      pinned={thread.pinnedAt != null}
      wokeAt={woke ? nowIso : null}
      timeLabel={time}
      snoozePresetMinute={undefined}
      resolvedSnoozePresets={undefined}
      project={project}
      projectIconFallbacks={undefined}
      providers={environments.providersByEnvironmentId.get(thread.environmentId)}
      providerInstance={resolveProviderInstance(thread)}
      environmentLabel={environmentLabel}
      environmentMachine={environments.machineByEnvironmentId.get(thread.environmentId)}
      rowLayout={rowLayout}
      showTrailingDivider={false}
      hideArrange
      selectionMode={selection.mode}
      multiSelected={selection.selectedKeys.has(scopedThreadKey(thread.environmentId, thread.id))}
      onStartMultiSelect={selection.start}
      onToggleMultiSelect={selection.toggle}
      selected={props.selected}
      onSelectThread={props.onSelectThread ?? actions.openThread}
      onOpenThreadPullRequests={actions.openThreadPullRequests}
      onDeleteThread={actions.confirmDeleteThread}
      onNewThreadOnBranch={actions.newThreadOnBranch}
      onRenameThread={actions.renameThread}
      onRegenerateThreadTitle={actions.regenerateThreadTitle}
      onSettleThread={actions.settleThread}
      onSnoozeThread={actions.snoozeThread}
      onUnsnoozeThread={actions.unsnoozeThread}
      onUnsettleThread={actions.unsettleThread}
      onArchiveThread={actions.archiveThread}
      onPinThread={actions.pinThread}
      onUnpinThread={actions.unpinThread}
      onSetThreadAutoSettle={actions.setThreadAutoSettle}
      onMoveThread={actions.moveThread}
      settlementSupported={environments.settlementEnvironmentIds.has(thread.environmentId)}
      snoozeSupported={environments.snoozeEnvironmentIds.has(thread.environmentId)}
      snoozePresets={environments.snoozePresetsByEnvironmentId.get(thread.environmentId)}
      pinningSupported={environments.pinningEnvironmentIds.has(thread.environmentId)}
      autoSettleOptOutSupported={environments.autoSettleOptOutEnvironmentIds.has(
        thread.environmentId,
      )}
      titleRegenerationSupported={environments.titleRegenerationEnvironmentIds.has(
        thread.environmentId,
      )}
      canOperateThread={permissions.canOperateThread}
      triageOnly={permissions.triageOnly}
      canMoveThreads={permissions.canMoveThreads}
      onSwipeableWillOpen={actions.onSwipeableWillOpen}
      onSwipeableClose={actions.onSwipeableClose}
      simultaneousSwipeGesture={actions.scrollGesture}
      accessibilityLabel={props.accessibilityLabel?.(info)}
      dotLabel={props.dotLabel}
      hideNewThreadOnBranch={props.hideNewThreadOnBranch}
      groupActions={props.groupActions}
      renderMenu={props.renderMenu}
      renderBody={renderBody && ((input) => renderBody(input, info))}
    />
  );
}
