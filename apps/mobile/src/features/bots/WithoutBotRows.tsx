import { useAtomValue } from "@effect/atom-react";
import { botMood, needsDecision, type BotMood } from "@yunoo/client-runtime/state/botStatus";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { effectiveSnoozed } from "@yunoo/client-runtime/state/thread-settled";
import * as DateTime from "effect/DateTime";
import { part, plural, useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { cn } from "../../lib/cn";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import { useProjects } from "../../state/entities";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import type { PendingNewTask } from "../../state/pending-new-tasks-model";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import {
  DEFAULT_THREAD_ROW_PERMISSIONS,
  type ThreadRowPermissions,
} from "../../state/thread-row-permissions";
import { threadRowPermissionsAtom } from "../../state/thread-row-permissions-atom";
import { useThreadRowLayout } from "../threads/thread-row-layout";
import {
  ThreadListV2PendingRow,
  ThreadListV2Row,
  type ThreadRowBodyInput,
} from "../threads/thread-list-v2-items";
import { useThreadRowProviderInstanceResolver } from "../threads/thread-provider-instance";
import { threadHasUnseenCompletion, resolveThreadListV2WokeAt } from "../threads/threadListV2";
import { EnvironmentBadge } from "./BotRows";
import { formatBotTime } from "./bots-list.logic";
import { useWithoutBotRowActions, useWithoutBotRowSelection } from "./useWithoutBotRows";

const FACE_SIZE = 40;

const DOT_CLASS: Partial<Record<BotMood, string>> = {
  working: "bg-adaptive-emerald-600-400",
  waiting: "bg-amber-400",
  error: "bg-red-500",
};

/** The round face of a thread: a speech bubble, with the state of the thread as a dot on it. */
function ThreadFace(props: { readonly mood: BotMood | null }) {
  const dot = props.mood === null ? undefined : DOT_CLASS[props.mood];
  return (
    <View
      className="items-center justify-center rounded-full bg-subtle"
      style={{ width: FACE_SIZE, height: FACE_SIZE }}
    >
      <SymbolView
        name="bubble.left"
        size={20}
        tintColorClassName="accent-foreground-muted"
        type="monochrome"
      />
      {dot === undefined ? null : (
        <View
          className={cn(
            "absolute bottom-0 right-0 size-3 rounded-full border-2 border-screen",
            dot,
          )}
        />
      )}
    </View>
  );
}

function useTimeText(at: string | null, now: number) {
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

/** The row's shape: the face, a title line with its badge, a second line, and the time with a marker. */
function MessengerRow(props: {
  readonly input: ThreadRowBodyInput;
  readonly face: ReactNode;
  readonly title: string;
  readonly environmentBadge: ReactNode;
  readonly detail: ReactNode;
  readonly time: string;
  readonly unread: boolean;
  readonly decision: boolean;
  readonly dimmed: boolean;
  /** Set by the Android menu, which opens on a long press of its child. */
  readonly onLongPress?: () => void;
}) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole={props.input.selection === null ? "button" : "checkbox"}
      accessibilityState={
        props.input.selection === null ? undefined : { checked: props.input.selection.checked }
      }
      accessibilityLabel={props.input.accessibilityLabel}
      accessibilityHint={props.input.accessibilityHint}
      className={cn(
        "flex-row items-center gap-3 bg-screen px-5 py-2.5 active:opacity-70",
        props.dimmed && "opacity-55",
      )}
      onPress={props.input.onPress}
      onLongPress={props.onLongPress}
    >
      {props.input.selection === null ? null : (
        <View
          pointerEvents="none"
          className={cn(
            "size-[22px] items-center justify-center rounded-full border-[1.75px]",
            props.input.selection.checked
              ? "border-primary bg-primary"
              : "border-secondary-border bg-transparent",
          )}
        >
          {props.input.selection.checked ? (
            <SymbolView
              name="checkmark"
              size={12}
              tintColorClassName="accent-primary-foreground"
              type="monochrome"
              weight="bold"
            />
          ) : null}
        </View>
      )}
      {props.face}
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-center gap-2">
          <Text numberOfLines={1} className="shrink text-lg font-yunoo-bold text-foreground">
            {props.title}
          </Text>
          {props.environmentBadge}
        </View>
        <Text numberOfLines={1} className="text-[15px] text-foreground-muted">
          {props.detail}
        </Text>
      </View>
      <View className="items-end gap-1.5 self-stretch justify-between py-0.5">
        <Text
          className={cn(
            "text-[15px] tabular-nums",
            props.unread ? "text-primary-text" : "text-foreground-muted",
          )}
        >
          {props.time}
        </Text>
        {props.decision ? (
          <View
            accessibilityLabel={gt`Decision waiting`}
            className="h-6 min-w-6 items-center justify-center rounded-full bg-amber-400 px-1.5"
          >
            <Text className="text-sm font-yunoo-bold text-black">1</Text>
          </View>
        ) : props.unread ? (
          <View className="size-3 rounded-full bg-primary" />
        ) : null}
      </View>
    </Pressable>
  );
}

function ThreadDetail(props: {
  readonly mood: BotMood;
  readonly project: string | null;
  readonly message: string;
}) {
  const gt = useGT();
  const lead =
    props.mood === "working"
      ? {
          text: gt({ context: "a thread's status, leads its last message" })`Working`,
          className: "text-adaptive-emerald-600-400",
        }
      : props.mood === "waiting"
        ? {
            text: gt({ context: "a thread's status, leads its last message" })`Your turn`,
            className: "text-warning-foreground",
          }
        : props.mood === "error"
          ? {
              text: gt({ context: "a thread's status, leads its last message" })`Error`,
              className: "text-danger-foreground",
            }
          : null;
  const rest = [props.project, props.message].filter((text) => text !== null && text !== "");
  return (
    <>
      {lead ? <Text className={lead.className}>{lead.text}</Text> : null}
      {lead && rest.length > 0 ? " · " : null}
      {rest.join(" · ")}
    </>
  );
}

/** One thread no bot owns, with the swipe actions and the menu of the thread list. */
export function WithoutBotThreadRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly now: number;
  readonly showEnvironment: boolean;
}) {
  const { thread, now } = props;
  const actions = useWithoutBotRowActions();
  const selection = useWithoutBotRowSelection();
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
  const message = thread.source.latestVisibleMessage;
  const at = message === null ? thread.updatedAt : DateTime.formatIso(message.updatedAt);
  const time = useTimeText(at, now);
  const mood = botMood([thread], now);
  const woke = !snoozed && !settled && resolveThreadListV2WokeAt(thread, { now: nowIso }) !== null;
  const unread = threadHasUnseenCompletion(thread) || woke;
  const labels = useSavedEnvironmentLabels();
  const environmentLabel = props.showEnvironment
    ? (labels.get(thread.environmentId) ?? null)
    : null;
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
      selectionMode={selection.mode}
      multiSelected={selection.selectedKeys.has(scopedThreadKey(thread.environmentId, thread.id))}
      onStartMultiSelect={selection.start}
      onToggleMultiSelect={selection.toggle}
      onSelectThread={actions.openThread}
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
      renderBody={(input) => (
        <MessengerRow
          input={input}
          face={<ThreadFace mood={mood === "idle" || mood === "done" ? null : mood} />}
          title={thread.title}
          environmentBadge={
            environmentLabel === null ? null : (
              <EnvironmentBadge environmentId={thread.environmentId} label={environmentLabel} />
            )
          }
          detail={
            <ThreadDetail
              mood={mood}
              project={project?.title ?? null}
              message={message?.text.trim().replace(/\s+/g, " ") ?? ""}
            />
          }
          time={time}
          unread={unread}
          decision={needsDecision(thread) === true}
          dimmed={snoozed || settled}
        />
      )}
    />
  );
}

/** A task that is not sent yet: a draft, or a message waiting for its environment. */
export function WithoutBotPendingRow(props: {
  readonly task: PendingNewTask;
  readonly now: number;
}) {
  const gt = useGT();
  const { task } = props;
  const actions = useWithoutBotRowActions();
  const environments = useAtomValue(threadListEnvironmentsAtom);
  const projects = useProjects();
  const project =
    projects.find(
      (candidate) =>
        scopedProjectKey(candidate.environmentId, candidate.id) ===
        scopedProjectKey(task.environmentId, task.projectId),
    ) ?? null;
  const time = useTimeText(task.createdAt, props.now);
  const state =
    task.kind === "draft" ? gt({ context: "a task not sent yet" })`Draft` : gt`Sends on reconnect`;
  return (
    <ThreadListV2PendingRow
      pendingTask={task}
      project={project}
      projectIconFallbacks={undefined}
      environmentLabel={null}
      environmentMachine={environments.machineByEnvironmentId.get(task.environmentId)}
      showPendingDivider={false}
      showTrailingDivider={false}
      onSelectPendingTask={actions.openPendingTask}
      onDeletePendingTask={actions.deletePendingTask}
      onSwipeableWillOpen={actions.onSwipeableWillOpen}
      onSwipeableClose={actions.onSwipeableClose}
      simultaneousSwipeGesture={actions.scrollGesture}
      renderBody={(input) => (
        <MessengerRow
          input={input}
          face={<ThreadFace mood={null} />}
          title={task.title}
          environmentBadge={null}
          detail={[state, project?.title].filter(Boolean).join(" · ")}
          time={time}
          unread={false}
          decision={false}
          dimmed={false}
        />
      )}
    />
  );
}

/** The section's heading: its name and a chevron; folded, it counts its threads. */
export function WithoutBotHeader(props: {
  readonly count: number;
  readonly collapsed: boolean;
  /** A search lists its matches under the heading, which then has nothing to fold. */
  readonly searching: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const title = props.collapsed
    ? gt`Threads without a bot · ${plural(
        { count: props.count },
        {
          one: part`${{ count: props.count }} thread`,
          other: part`${{ count: props.count }} threads`,
        },
      )}`
    : gt`Threads without a bot`;
  return (
    <Pressable
      accessibilityRole={props.searching ? "header" : "button"}
      accessibilityState={props.searching ? undefined : { expanded: !props.collapsed }}
      accessibilityLabel={title}
      disabled={props.searching}
      className="flex-row items-center gap-2 px-5 pb-1 pt-4 active:opacity-70"
      onPress={props.onPress}
    >
      <Text numberOfLines={1} className="shrink text-base text-foreground-muted">
        {title}
      </Text>
      {props.searching ? null : (
        <SymbolView
          name={props.collapsed ? "chevron.right" : "chevron.down"}
          size={13}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      )}
    </Pressable>
  );
}
