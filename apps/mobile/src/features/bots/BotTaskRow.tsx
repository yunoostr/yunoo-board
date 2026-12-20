import type { BotThread } from "@yunoo/client-runtime/state/botStatus";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import type { ThreadRowBodyInput } from "../threads/thread-row-body-input";
import {
  type BotTaskState,
  botTaskAccessibilityLabel,
  botTaskIsDone,
  botTaskMessage,
  botTaskState,
  botTaskTitle,
} from "./bot-page.logic";
import {
  SelectionCheckbox,
  ThreadGestureRow,
  type ThreadGestureRowInfo,
  useTimeText,
} from "./ThreadGestureRow";

const DOT_CLASS: Record<BotTaskState, string> = {
  working: "bg-adaptive-emerald-600-400",
  waiting: "bg-amber-400",
  error: "bg-danger",
  done: "bg-primary",
};

/** The task as a screen reader says it, given its state: title, state, flags, last message and time. */
function useTaskLabel(thread: BotThread) {
  const gt = useGT();
  const flagContext = { context: "a task's flag, read by a screen reader" };
  const settled = gt(flagContext)`Settled`;
  const snoozed = gt(flagContext)`Snoozed`;
  const pinned = gt(flagContext)`Pinned`;
  const state = {
    working: gt({ context: "a task's state, read by a screen reader" })`In progress`,
    waiting: gt({ context: "a task's state, read by a screen reader" })`Decision needed`,
    error: gt({ context: "a task's state, read by a screen reader" })`Error`,
    done: gt({ context: "a task's state, read by a screen reader" })`Done`,
  }[botTaskState(thread)];
  return (info: Pick<ThreadGestureRowInfo, "time" | "settled" | "snoozed">) =>
    botTaskAccessibilityLabel({
      title: botTaskTitle(thread),
      state,
      flags: [
        ...(info.settled ? [settled] : []),
        ...(info.snoozed ? [snoozed] : []),
        ...(thread.pinnedAt != null ? [pinned] : []),
      ],
      message: botTaskMessage(thread),
      time: info.time,
    });
}

function TaskBody(props: {
  readonly thread: BotThread;
  readonly info: Pick<ThreadGestureRowInfo, "time" | "settled" | "snoozed">;
  readonly input: ThreadRowBodyInput;
  /** Set by the Android menu, which opens on a long press of its child. */
  readonly onLongPress?: () => void;
}) {
  const { thread, input } = props;
  const message = botTaskMessage(thread);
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
        (botTaskIsDone(thread) || props.info.settled || props.info.snoozed) && "opacity-60",
      )}
      onPress={input.onPress}
      onLongPress={props.onLongPress}
    >
      {input.selection === null ? null : (
        <View className="mt-0.5">
          <SelectionCheckbox checked={input.selection.checked} />
        </View>
      )}
      <View className={cn("mt-2 size-3 rounded-full", DOT_CLASS[botTaskState(thread)])} />
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-baseline gap-3">
          <Text numberOfLines={1} className="shrink flex-1 text-lg font-yunoo-bold text-foreground">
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
          <Text className="text-[15px] tabular-nums text-foreground-muted">{props.info.time}</Text>
        </View>
        {message === "" ? null : (
          <Text numberOfLines={2} className="text-[15px] text-foreground-muted">
            {message}
          </Text>
        )}
      </View>
    </Pressable>
  );
}

/** A task of a bot with the swipe actions, the menu and the selection of the thread list. */
export function BotTaskRow(props: { readonly thread: BotThread; readonly now: number }) {
  const label = useTaskLabel(props.thread);
  return (
    <ThreadGestureRow
      accessibilityLabel={label}
      hideNewThreadOnBranch
      thread={props.thread}
      now={props.now}
      timeAt={props.thread.updatedAt}
      showEnvironment={false}
      renderBody={(input, info) => <TaskBody thread={props.thread} info={info} input={input} />}
    />
  );
}

/** A task of a bot whose machine does not answer: it opens, nothing else. */
export function BotTaskReadOnlyRow(props: {
  readonly thread: BotThread;
  readonly now: number;
  readonly onPress: () => void;
}) {
  const time = useTimeText(props.thread.updatedAt, props.now);
  const label = useTaskLabel(props.thread);
  const info = { time, settled: false, snoozed: false };
  return (
    <TaskBody
      thread={props.thread}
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
