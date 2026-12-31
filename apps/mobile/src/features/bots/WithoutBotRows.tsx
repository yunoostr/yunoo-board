import { useAtomValue } from "@effect/atom-react";
import { messagePreviewLine } from "@yunoo/client-runtime/state/botMailRows";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { part, plural, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, type PressableProps, View } from "react-native";
import type { EnvironmentThreadSearchMatch } from "@yunoo/client-runtime/state/thread-search";

import { BotFace } from "../../components/BotFace";
import { ThreadDot, useThreadDot } from "../../components/ThreadDot";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { useProjects } from "../../state/entities";
import {
  resolveThreadPrBadgeAction,
  type ThreadPrPresentation,
} from "../../state/thread-pr-presentation";
import { useThreadPr } from "../../state/use-thread-pr";
import type { PendingNewTask } from "../../state/pending-new-tasks-model";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";
import { ThreadSearchMatchExcerpt } from "../threads/thread-search-match";
import { requestThreadMessageJump } from "../threads/threadMessageJump";
import { ThreadListV2PendingRow } from "../threads/thread-list-v2-items";
import type { ThreadRowBodyInput } from "../threads/thread-row-body-input";
import { threadHasUnseenCompletion } from "../threads/threadListV2";
import { EnvironmentBadge } from "./BotRows";
import {
  SelectionCheckbox,
  ThreadGestureRow,
  TitleLineSlot,
  useTimeText,
  useTitleLine,
} from "./ThreadGestureRow";
import { threadRowIsFaded } from "./bot-page.logic";
import { standsForNoProject, threadActivityAt } from "./bots-list.logic";
import { useThreadRowActions } from "./useWithoutBotRows";

/** Within the title's line. */
const INLINE_FACE_SIZE = 22;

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

/** Draws a row in place of `MessengerRow`, with the same actions around it. */
type MessengerRowComponent = (props: MessengerRowProps) => ReactNode;

/** The row's shape: what stands before the title, the title with its badges, a second line, the time. */
export interface MessengerRowProps {
  readonly input: ThreadRowBodyInput;
  /** The thread's dot, or the icon of a task that is no thread yet. */
  readonly lead: ReactNode;
  /** The bot of a thread a search found, just before the title. */
  readonly face?: ReactNode;
  readonly title: string;
  readonly environmentBadge: ReactNode;
  /** The linked pull request, after the title. */
  readonly pullRequest?: ReactNode;
  /** Null leaves the title alone. */
  readonly detail: ReactNode;
  /** Null for a thread that has not started. */
  readonly time: string | null;
  /** The thread open next to the list, on a wide screen. */
  readonly selected?: boolean;
  readonly unread: boolean;
  readonly dimmed: boolean;
  /** `input.onPress`, or the menu's own around it: iOS drops the press that opened the menu. */
  readonly onPress: PressableProps["onPress"];
  /** Set by the iOS menu, to tell a new touch from the one that opened it. */
  readonly onTouchStart?: PressableProps["onTouchStart"];
  /** Set by the Android menu, which opens on a long press of its child. */
  readonly onLongPress?: () => void;
}

function MessengerRow(props: MessengerRowProps) {
  const { largeText } = useTitleLine();
  const end =
    props.time === null && !props.unread ? null : (
      <View
        className={
          largeText
            ? "flex-row items-center gap-3"
            : "items-end gap-1.5 self-stretch justify-between py-0.5"
        }
      >
        <Text
          className={cn(
            "text-[15px] tabular-nums",
            props.unread ? "text-primary-text" : "text-foreground-muted",
          )}
        >
          {props.time}
        </Text>
        {props.unread ? <View className="size-3 rounded-full bg-primary" /> : null}
      </View>
    );
  return (
    <Pressable
      accessibilityRole={props.input.selection === null ? "button" : "checkbox"}
      accessibilityState={props.input.accessibilityState}
      accessibilityLabel={props.input.accessibilityLabel}
      accessibilityHint={props.input.accessibilityHint}
      accessibilityActions={props.input.accessibilityActions}
      onAccessibilityAction={props.input.onAccessibilityAction}
      className={cn(
        "flex-row items-start gap-3 px-5 py-2.5 active:opacity-70",
        props.selected ? "bg-thread-selected" : "bg-screen",
        props.dimmed && "opacity-55",
      )}
      onPress={props.onPress}
      onTouchStart={props.onTouchStart}
      onLongPress={props.onLongPress}
    >
      {props.input.selection === null ? null : (
        <TitleLineSlot>
          <SelectionCheckbox checked={props.input.selection.checked} />
        </TitleLineSlot>
      )}
      <TitleLineSlot>{props.lead}</TitleLineSlot>
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-center gap-2">
          {props.face}
          <Text
            numberOfLines={largeText ? 2 : 1}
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
        {props.detail === null ? null : (
          <Text
            numberOfLines={1}
            className={cn(
              "text-[15px]",
              props.selected ? "text-thread-selected-foreground-muted" : "text-foreground-muted",
            )}
          >
            {props.detail}
          </Text>
        )}
        {largeText ? end : null}
      </View>
      {largeText ? null : end}
    </Pressable>
  );
}

/** One thread no bot owns, with the swipe actions and the menu of the thread list. */
export function WithoutBotThreadRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly now: number;
  readonly showEnvironment: boolean;
  /** Where the thread is, beside its title in place of its environment. */
  readonly place?: string | null;
  /** The thread open next to the list (a wide screen), whose row is highlighted. */
  readonly selected: boolean;
  /** Set on a search result: the bot whose face stands before the title. */
  readonly bot: DirectoryBot | null;
  /** Set on a thread a search found by its messages: the excerpt, and the message to open. */
  readonly match: EnvironmentThreadSearchMatch | null;
  readonly searchQuery: string;
  readonly row?: MessengerRowComponent;
}) {
  const { thread, now, match, row: Row = MessengerRow } = props;
  const actions = useThreadRowActions();
  const m = useMessages();
  const message = thread.source.latestVisibleMessage;
  const dot = useThreadDot(thread);
  const queued = dot.state.dot === "queued";
  const { dotSize } = useTitleLine();
  const pr = useThreadPr(thread);
  const openThread = (opened: EnvironmentThreadShell) => {
    if (match?.messageId) {
      requestThreadMessageJump(scopedThreadKey(opened.environmentId, opened.id), match.messageId);
    }
    actions.openThread(opened);
  };
  return (
    <ThreadGestureRow
      thread={thread}
      now={now}
      timeAt={threadActivityAt(thread)}
      showEnvironment={props.showEnvironment}
      place={props.place ?? null}
      selected={props.selected}
      onSelectThread={openThread}
      dotLabel={dot.label}
      renderBody={(input, info) => (
        <Row
          input={input}
          onPress={input.onPress}
          lead={<ThreadDot state={dot.state} size={dotSize} />}
          face={
            props.bot === null ? null : (
              <BotFace
                environmentId={props.bot.environmentId}
                bot={props.bot.bot}
                mood="idle"
                size={INLINE_FACE_SIZE}
              />
            )
          }
          title={thread.title}
          selected={props.selected}
          environmentBadge={
            info.environmentLabel === null ? null : props.place ? (
              <Text className="shrink text-sm text-foreground-muted" numberOfLines={1}>
                {props.place}
              </Text>
            ) : (
              <EnvironmentBadge
                environmentId={thread.environmentId}
                label={info.environmentLabel}
              />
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
            ) : queued ? null : (
              [
                // The new design names no project where there is none.
                props.row && info.withoutProject ? null : info.projectTitle,
                message === null ? null : messagePreviewLine(message, m),
              ]
                .filter(Boolean)
                .join(" · ")
            )
          }
          time={queued ? null : info.time}
          unread={threadHasUnseenCompletion(thread) || info.woke}
          dimmed={threadRowIsFaded(dot.state.dot, info)}
        />
      )}
    />
  );
}

/** A task that is not sent yet: a draft, or a message waiting for its environment. */
export function WithoutBotPendingRow(props: {
  readonly task: PendingNewTask;
  readonly now: number;
  /** The bot it is written to, whose face stands before the title. */
  readonly bot?: DirectoryBot | null;
  readonly row?: MessengerRowComponent;
}) {
  const gt = useGT();
  const { bot = null, task, row: Row = MessengerRow } = props;
  const actions = useThreadRowActions();
  const environments = useAtomValue(threadListEnvironmentsAtom);
  const projects = useProjects();
  const project =
    projects.find(
      (candidate) =>
        scopedProjectKey(candidate.environmentId, candidate.id) ===
        scopedProjectKey(task.environmentId, task.projectId),
    ) ?? null;
  const time = useTimeText(task.createdAt, props.now);
  const { dotSize } = useTitleLine();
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
        <Row
          input={input}
          onPress={input.onPress}
          lead={
            <SymbolView
              name="bubble.left"
              size={dotSize}
              tintColorClassName="accent-foreground-muted"
            />
          }
          face={
            bot === null ? null : (
              <BotFace
                environmentId={bot.environmentId}
                bot={bot.bot}
                mood="idle"
                size={INLINE_FACE_SIZE}
              />
            )
          }
          title={task.title}
          environmentBadge={null}
          detail={[
            state,
            bot?.bot.name,
            props.row && project !== null && standsForNoProject(project) ? null : project?.title,
          ]
            .filter(Boolean)
            .join(" · ")}
          time={time}
          unread={false}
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
        />
      )}
    </Pressable>
  );
}
