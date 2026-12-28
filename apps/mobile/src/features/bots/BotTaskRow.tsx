import { type BotTask, taskDotThread } from "@yunoo/client-runtime/state/botStatus";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { ThreadDot, useThreadDot } from "../../components/ThreadDot";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import type { ThreadRowBodyInput } from "../threads/thread-row-body-input";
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
function useTaskLabel(task: BotTask) {
  const gt = useGT();
  const { thread } = task;
  const { label, state } = useThreadDot(taskDotThread(task));
  const flagContext = { context: "a task's flag, read by a screen reader" };
  const settled = gt(flagContext)`Settled`;
  const snoozed = gt(flagContext)`Snoozed`;
  const pinned = gt(flagContext)`Pinned`;
  return (info: RowInfo) =>
    botTaskAccessibilityLabel({
      state: label,
      title: botTaskTitle(thread),
      flags: [
        ...(info.settled ? [settled] : []),
        ...(info.snoozed ? [snoozed] : []),
        ...(thread.pinnedAt != null ? [pinned] : []),
      ],
      message: botTaskMessage(thread),
      time: state.dot === "queued" ? "" : info.time,
    });
}

function TaskBody(props: {
  readonly task: BotTask;
  readonly info: RowInfo;
  readonly input: ThreadRowBodyInput;
  /** Set by the Android menu, which opens on a long press of its child. */
  readonly onLongPress?: () => void;
}) {
  const { info, input } = props;
  const { thread } = props.task;
  const { state } = useThreadDot(taskDotThread(props.task));
  const { dotSize, largeText } = useTitleLine();
  const message = botTaskMessage(thread);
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
      onPress={input.onPress}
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
            {botTaskTitle(thread)}
          </Text>
          {thread.pinnedAt == null ? null : (
            <SymbolView
              name="pin"
              size={12}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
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
export function BotTaskRow(props: { readonly task: BotTask; readonly now: number }) {
  const { thread } = props.task;
  const label = useTaskLabel(props.task);
  return (
    <ThreadGestureRow
      accessibilityLabel={label}
      hideNewThreadOnBranch
      thread={thread}
      now={props.now}
      timeAt={thread.updatedAt}
      showEnvironment={false}
      renderBody={(input, info) => <TaskBody task={props.task} info={info} input={input} />}
    />
  );
}

/** A task of a bot whose machine does not answer: it opens, nothing else. */
export function BotTaskReadOnlyRow(props: {
  readonly task: BotTask;
  readonly now: number;
  readonly onPress: () => void;
}) {
  const time = useTimeText(props.task.thread.updatedAt, props.now);
  const label = useTaskLabel(props.task);
  const info = { time, settled: false, snoozed: false };
  return (
    <TaskBody
      task={props.task}
      info={info}
      input={{
        accessibilityLabel: label(info),
        accessibilityHint: "",
        selection: null,
        onPress: props.onPress,
      }}
    />
  );
}
