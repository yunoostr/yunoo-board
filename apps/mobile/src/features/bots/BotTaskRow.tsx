import { type BotTask, taskDotThread } from "@yunoo/client-runtime/state/botStatus";
import { useGT, useMessages } from "gt-react-native";
import { Platform, Pressable, type PressableProps, View } from "react-native";

import { ThreadDot, useThreadDot } from "../../components/ThreadDot";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import { useSentTaskTitle } from "../../state/use-sent-task-title";
import { threadGroupChoice, threadGroupMenuActions } from "../threads/thread-group-menu";
import type { ThreadRowBodyInput } from "../threads/thread-row-body-input";
import type { ThreadGroupActions } from "../threads/useThreadGroupActions";
import {
  botTaskAccessibilityLabel,
  botTaskMessage,
  botTaskTitle,
  threadRowIsFaded,
} from "./bot-page.logic";
import {
  SelectionCheckbox,
  ThreadGestureRow,
  type ThreadGestureRowInfo,
  TitleLineSlot,
  useTimeText,
  useTitleLine,
} from "./ThreadGestureRow";

type RowInfo = Pick<ThreadGestureRowInfo, "time" | "settled" | "snoozed">;

/** The task as a screen reader says it: state, title, flags, last message and time. */
export function useTaskLabel(task: BotTask) {
  const gt = useGT();
  const m = useMessages();
  const { thread } = task;
  const title = botTaskTitle(thread, useSentTaskTitle(thread));
  const { label, state } = useThreadDot(taskDotThread(task));
  const settled = gt({ context: "a task's flag, read by a screen reader" })`Settled`;
  const snoozed = gt({ context: "a task's flag, read by a screen reader" })`Snoozed`;
  const pinned = gt({ context: "a task's flag, read by a screen reader" })`Pinned`;
  return (info: RowInfo) =>
    botTaskAccessibilityLabel({
      state: label,
      title,
      flags: [
        ...(info.settled ? [settled] : []),
        ...(info.snoozed ? [snoozed] : []),
        ...(thread.pinnedAt != null ? [pinned] : []),
      ],
      message: botTaskMessage(thread, m),
      time: state.dot === "queued" ? "" : info.time,
    });
}

function TaskBody(props: {
  readonly task: BotTask;
  readonly info: RowInfo;
  readonly input: ThreadRowBodyInput;
  /** `input.onPress`, or the menu's own around it: iOS drops the press that opened the menu. */
  readonly onPress: PressableProps["onPress"];
  /** Set by the iOS menu, to tell a new touch from the one that opened it. */
  readonly onTouchStart?: PressableProps["onTouchStart"];
  /** Set by the Android menu, which opens on a long press of its child. */
  readonly onLongPress?: () => void;
}) {
  const { info, input } = props;
  const { thread } = props.task;
  const { state } = useThreadDot(taskDotThread(props.task));
  const { dotSize, largeText } = useTitleLine();
  const title = botTaskTitle(thread, useSentTaskTitle(thread));
  const message = botTaskMessage(thread, useMessages());
  // A thread in the queue has not started: it has no time to show.
  const time =
    state.dot === "queued" ? null : (
      <Text className="text-[15px] tabular-nums text-foreground-muted">{info.time}</Text>
    );
  return (
    <Pressable
      accessibilityRole={input.selection === null ? "button" : "checkbox"}
      accessibilityState={input.accessibilityState}
      accessibilityLabel={input.accessibilityLabel}
      accessibilityHint={input.accessibilityHint === "" ? undefined : input.accessibilityHint}
      accessibilityActions={input.accessibilityActions}
      onAccessibilityAction={input.onAccessibilityAction}
      className={cn(
        "flex-row items-start gap-3 bg-screen px-5 py-3 active:opacity-70",
        threadRowIsFaded(state.dot, info) && "opacity-60",
      )}
      onPress={props.onPress}
      onTouchStart={props.onTouchStart}
      onLongPress={props.onLongPress}
    >
      {input.selection === null ? null : (
        <TitleLineSlot>
          <SelectionCheckbox checked={input.selection.checked} />
        </TitleLineSlot>
      )}
      <TitleLineSlot>
        <ThreadDot state={state} size={dotSize} />
      </TitleLineSlot>
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-baseline gap-3">
          <Text
            numberOfLines={largeText ? 2 : 1}
            className="shrink flex-1 text-lg font-yunoo-bold text-foreground"
          >
            {title}
          </Text>
          {thread.pinnedAt == null ? null : (
            <SymbolView name="pin" size={12} tintColorClassName="accent-foreground-muted" />
          )}
          {largeText ? null : time}
        </View>
        {message === "" ? null : (
          <Text numberOfLines={2} className="text-[15px] text-foreground-muted">
            {message}
          </Text>
        )}
        {largeText ? time : null}
      </View>
    </Pressable>
  );
}

/** A task of a bot with the swipe actions, the menu and the selection of the thread list. */
export function BotTaskRow(props: {
  readonly task: BotTask;
  readonly now: number;
  readonly groupActions: ThreadGroupActions | null;
}) {
  const { thread } = props.task;
  const label = useTaskLabel(props.task);
  return (
    <ThreadGestureRow
      accessibilityLabel={label}
      hideNewThreadOnBranch
      groupActions={props.groupActions}
      thread={thread}
      now={props.now}
      timeAt={thread.updatedAt}
      showEnvironment={false}
      renderBody={(input, info) => (
        <TaskBody task={props.task} info={info} input={input} onPress={input.onPress} />
      )}
    />
  );
}

/** A task that only opens: on the page of a bot whose machine does not answer, and on the bot's sheet, where its menu moves it between groups. */
export function BotTaskReadOnlyRow(props: {
  readonly task: BotTask;
  readonly now: number;
  readonly groupActions: ThreadGroupActions | null;
  readonly onPress: () => void;
}) {
  const m = useMessages();
  const { groupActions } = props;
  const { thread } = props.task;
  const time = useTimeText(thread.updatedAt, props.now);
  const label = useTaskLabel(props.task);
  const info = { time, settled: false, snoozed: false };
  const body = (
    <TaskBody
      task={props.task}
      info={info}
      input={{
        accessibilityLabel: label(info),
        accessibilityHint: "",
        selection: null,
        onPress: props.onPress,
      }}
      onPress={props.onPress}
    />
  );
  if (groupActions === null) return body;
  return (
    <Menu
      accessibilityLabel={label(info)}
      actions={threadGroupMenuActions(
        { thread, groups: groupActions.groups, inlineSections: Platform.OS === "ios" },
        m,
      )}
      onPressAction={({ nativeEvent }) => {
        const choice = threadGroupChoice(nativeEvent.event);
        if (choice !== null) groupActions.changeThread(thread, choice);
      }}
      shouldOpenOnLongPress
    >
      {body}
    </Menu>
  );
}
