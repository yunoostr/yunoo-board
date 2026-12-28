import type { BotTask } from "@yunoo/client-runtime/state/botStatus";
import { resolveThreadDot, threadDotLabel } from "@yunoo/client-runtime/state/thread-dot";
import { part, plural, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { ThreadDot } from "../../components/ThreadDot";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import type { ThreadGroupActions } from "../threads/useThreadGroupActions";
import type { ShownBotTaskGroup } from "./bot-page.logic";
import { useTitleLine } from "./ThreadGestureRow";

/** A thread group's heading: its name, how many of its threads are done, and what calls for the user while it is folded. */
function GroupHeading(props: {
  readonly tasks: ShownBotTaskGroup;
  readonly actions: ThreadGroupActions | null;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { dotSize, largeText } = useTitleLine();
  const { actions } = props;
  const { group, tasks, doneCount, open } = props.tasks;
  const calls = open ? [] : props.tasks.calls.map((thread) => resolveThreadDot(thread));
  const count = tasks.length;
  const label = [
    group.name,
    ...calls.map((state) => threadDotLabel(state, m)),
    gt`${plural(
      { count },
      {
        one: part`${{ done: doneCount }} of ${{ count }} thread done`,
        other: part`${{ done: doneCount }} of ${{ count }} threads done`,
      },
    )}`,
  ].join(", ");
  const menu =
    actions === null
      ? null
      : [
          {
            id: "rename",
            title: gt`Rename group`,
            image: "pencil",
            run: () => actions.renameGroup(group),
          },
          {
            id: "dissolve",
            title: gt`Ungroup threads`,
            image: "personalhotspot.slash",
            run: () => actions.dissolveGroup(group),
          },
        ];
  const run = (id: string) => menu?.find((action) => action.id === id)?.run();
  const heading = (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={label}
      // The menu opens on a long press; a screen reader finds the same two in its actions.
      accessibilityActions={menu?.map(({ id, title }) => ({ name: id, label: title }))}
      onAccessibilityAction={(event) => run(event.nativeEvent.actionName)}
      className={cn(
        "min-h-[44px] bg-screen px-5 py-2.5 active:opacity-70",
        largeText ? "gap-1" : "flex-row items-center gap-3",
      )}
      onPress={props.onPress}
    >
      <View className={cn("flex-row items-center gap-2", !largeText && "min-w-0 flex-1")}>
        <Text numberOfLines={largeText ? 2 : 1} className="shrink text-base text-foreground-muted">
          {group.name}
        </Text>
        <SymbolView
          name={open ? "chevron.down" : "chevron.right"}
          size={13}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      </View>
      <View className="flex-row items-center gap-2.5">
        {calls.map((state) => (
          <ThreadDot key={state.dot} state={state} size={dotSize} />
        ))}
        <Text className="text-[15px] tabular-nums text-foreground-muted">
          {gt({
            context: "how many threads of a group are done",
          })`${{ done: doneCount }} of ${{ count }}`}
        </Text>
      </View>
    </Pressable>
  );
  if (menu === null) return heading;
  return (
    <Menu
      accessibilityLabel={label}
      actions={menu.map(({ id, title, image }) => ({ id, title, image }))}
      onPressAction={({ nativeEvent }) => run(nativeEvent.event)}
      shouldOpenOnLongPress
    >
      {heading}
    </Menu>
  );
}

/** A bot's thread groups, under its threads in no group: a heading each, and all its threads while it is open. */
export function BotTaskGroups(props: {
  readonly groups: ReadonlyArray<ShownBotTaskGroup>;
  readonly actions: ThreadGroupActions | null;
  readonly onSetOpen: (key: string, open: boolean) => void;
  readonly renderTask: (task: BotTask) => ReactNode;
}) {
  return props.groups.map((tasks) => (
    <View key={tasks.key}>
      <GroupHeading
        tasks={tasks}
        actions={props.actions}
        onPress={() => props.onSetOpen(tasks.key, !tasks.open)}
      />
      {tasks.open
        ? tasks.tasks.map((task) => <View key={task.thread.id}>{props.renderTask(task)}</View>)
        : null}
    </View>
  ));
}
