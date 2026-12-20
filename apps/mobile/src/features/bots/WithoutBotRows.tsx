import { useAtomValue } from "@effect/atom-react";
import { botMood, needsDecision, type BotMood } from "@yunoo/client-runtime/state/botStatus";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { effectiveSnoozed } from "@yunoo/client-runtime/state/thread-settled";
import { part, plural, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import type { EnvironmentThreadSearchMatch } from "@yunoo/client-runtime/state/thread-search";

import { BotFace } from "../../components/BotFace";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { cn } from "../../lib/cn";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { useProjects } from "../../state/entities";
import {
  resolveThreadPrBadgeAction,
  type ThreadPrPresentation,
} from "../../state/thread-pr-presentation";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import { useThreadPr } from "../../state/use-thread-pr";
import type { PendingNewTask } from "../../state/pending-new-tasks-model";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import {
  DEFAULT_THREAD_ROW_PERMISSIONS,
  type ThreadRowPermissions,
} from "../../state/thread-row-permissions";
import { threadRowPermissionsAtom } from "../../state/thread-row-permissions-atom";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";
import { ThreadSearchMatchExcerpt } from "../threads/thread-search-match";
import { requestThreadMessageJump } from "../threads/threadMessageJump";
import { useThreadRowLayout } from "../threads/thread-row-layout";
import { ThreadListV2PendingRow, ThreadListV2Row } from "../threads/thread-list-v2-items";
import type { ThreadRowBodyInput } from "../threads/thread-row-body-input";
import { useThreadRowProviderInstanceResolver } from "../threads/thread-provider-instance";
import { threadHasUnseenCompletion, resolveThreadListV2WokeAt } from "../threads/threadListV2";
import { EnvironmentBadge } from "./BotRows";
import { formatBotTime, threadActivityAt } from "./bots-list.logic";
import { useWithoutBotRowActions, useWithoutBotRowSelection } from "./useWithoutBotRows";

const FACE_SIZE = 40;

const DOT_CLASS: Partial<Record<BotMood, string>> = {
  working: "bg-adaptive-emerald-600-400",
  waiting: "bg-amber-400",
  error: "bg-red-500",
};

/**
 * The round face of a thread: a speech bubble, or the face of its bot, with the state of the
 * thread as a dot on it.
 */
function ThreadFace(props: { readonly mood: BotMood | null; readonly bot?: DirectoryBot | null }) {
  const dot = props.mood === null ? undefined : DOT_CLASS[props.mood];
  return (
    <View
      className={cn("items-center justify-center rounded-full", !props.bot && "bg-subtle")}
      style={{ width: FACE_SIZE, height: FACE_SIZE }}
    >
      {props.bot ? (
        <BotFace
          environmentId={props.bot.environmentId}
          bot={props.bot.bot}
          mood={props.mood ?? "idle"}
          size={FACE_SIZE}
        />
      ) : (
        <SymbolView
          name="bubble.left"
          size={20}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      )}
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

/** The linked pull request as a small badge that opens its page, as on the thread list's rows. */
function PullRequestBadge(props: {
  readonly pr: ThreadPrPresentation;
  readonly onPress: () => void;
}) {
  const m = useMessages();
  const { pr } = props;
  return (
    <Pressable
      // Padding cancelled by negative margin grows the touch target without moving the badge.
      className="-m-2.5 shrink-0 flex-row items-center gap-1 p-2.5"
      accessibilityRole="button"
      accessibilityLabel={resolveThreadPrBadgeAction(pr, m).accessibilityLabel}
      onPress={props.onPress}
      // Handle long-press so opening the row menu cannot also open the PR on release.
      onLongPress={() => undefined}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <SymbolView
        name={
          pr.kind === "stack"
            ? PullRequestGlyph.stack
            : pr.state === null
              ? PullRequestGlyph.pullRequest
              : pullRequestStatus({ state: pr.state, isDraft: pr.isDraft }).icon
        }
        size={12}
        tintColorClassName={
          pr.state === null || pr.isDraft
            ? "accent-foreground-muted"
            : pr.state === "open"
              ? "accent-adaptive-emerald-600-400"
              : pr.state === "closed"
                ? "accent-adaptive-rose-600-400"
                : "accent-adaptive-violet-600-400"
        }
      />
      <Text
        accessibilityLabel={pr.accessibilityLabel}
        className={cn("font-mono text-xs", pr.textClassName)}
      >
        {pr.label}
      </Text>
    </Pressable>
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
  /** The linked pull request, after the title. */
  readonly pullRequest?: ReactNode;
  readonly detail: ReactNode;
  readonly time: string;
  /** The thread open next to the list, on a wide screen. */
  readonly selected?: boolean;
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
      accessibilityState={props.input.accessibilityState}
      accessibilityLabel={props.input.accessibilityLabel}
      accessibilityHint={props.input.accessibilityHint}
      accessibilityActions={props.input.accessibilityActions}
      onAccessibilityAction={props.input.onAccessibilityAction}
      className={cn(
        "flex-row items-center gap-3 px-5 py-2.5 active:opacity-70",
        props.selected ? "bg-thread-selected" : "bg-screen",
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
          <Text
            numberOfLines={1}
            className={cn(
              "shrink text-lg font-yunoo-bold",
              props.selected ? "text-thread-selected-foreground" : "text-foreground",
            )}
          >
            {props.title}
          </Text>
          {props.environmentBadge}
          {props.pullRequest}
        </View>
        <Text
          numberOfLines={1}
          className={cn(
            "text-[15px]",
            props.selected ? "text-thread-selected-foreground-muted" : "text-foreground-muted",
          )}
        >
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
  /** The thread open next to the list (a wide screen), whose row is highlighted. */
  readonly selected: boolean;
  /** Set on a search result: the bot whose face the thread shows. */
  readonly bot: DirectoryBot | null;
  /** Set on a thread a search found by its messages: the excerpt, and the message to open. */
  readonly match: EnvironmentThreadSearchMatch | null;
  readonly searchQuery: string;
}) {
  const { thread, now, match } = props;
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
  const time = useTimeText(threadActivityAt(thread), now);
  const mood = botMood([thread], now);
  const woke = !snoozed && !settled && resolveThreadListV2WokeAt(thread, { now: nowIso }) !== null;
  const unread = threadHasUnseenCompletion(thread) || woke;
  const labels = useSavedEnvironmentLabels();
  const environmentLabel = props.showEnvironment
    ? (labels.get(thread.environmentId) ?? null)
    : null;
  const pr = useThreadPr(thread);
  const openThread = (opened: EnvironmentThreadShell) => {
    if (match?.messageId) {
      requestThreadMessageJump(scopedThreadKey(opened.environmentId, opened.id), match.messageId);
    }
    actions.openThread(opened);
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
      selectionMode={selection.mode}
      multiSelected={selection.selectedKeys.has(scopedThreadKey(thread.environmentId, thread.id))}
      onStartMultiSelect={selection.start}
      onToggleMultiSelect={selection.toggle}
      selected={props.selected}
      hideArrange
      onSelectThread={openThread}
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
          face={
            <ThreadFace mood={mood === "idle" || mood === "done" ? null : mood} bot={props.bot} />
          }
          title={thread.title}
          selected={props.selected}
          environmentBadge={
            environmentLabel === null ? null : (
              <EnvironmentBadge environmentId={thread.environmentId} label={environmentLabel} />
            )
          }
          pullRequest={
            pr === null ? null : (
              <PullRequestBadge
                pr={pr}
                onPress={() => actions.openThreadPullRequests(thread, pr)}
              />
            )
          }
          detail={
            match ? (
              <ThreadSearchMatchExcerpt
                match={match}
                query={props.searchQuery}
                selected={props.selected}
                compact
              />
            ) : (
              <ThreadDetail
                mood={mood}
                project={project?.title ?? null}
                message={message?.text.trim().replace(/\s+/g, " ") ?? ""}
              />
            )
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
  const title = props.searching
    ? gt({ context: "heading above the threads a search found, a bot's included" })`Threads`
    : props.collapsed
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
