import { useAtomValue } from "@effect/atom-react";
import { type BotTask, taskDotThread } from "@yunoo/client-runtime/state/botStatus";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import type { ThreadGroup, ThreadId } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { useThreadDot } from "../../components/ThreadDot";
import { botPageTasks, botTaskTitle, TASK_PAGE_SIZE } from "../../features/bots/bot-page.logic";
import { useTaskLabel } from "../../features/bots/BotTaskRow";
import { useTimeText } from "../../features/bots/ThreadGestureRow";
import { useBotTaskList } from "../../features/bots/useBotTaskList";
import { useNowMinuteMs } from "../../lib/clock";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { environmentThreadShells } from "../../state/threads";
import { useSentTaskTitle } from "../../state/use-sent-task-title";
import { DiscussionsSection } from "../discussions/DiscussionRows";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdRow } from "../NdRow";
import { NdStateIcon } from "../NdStateIcon";
import { splitBotThreads, threadPutAway, threadStaysInSight } from "./bot-threads.logic";

function BotThreadRow(props: {
  readonly task: BotTask;
  readonly now: number;
  readonly selected: boolean;
  readonly onPress: () => void;
  readonly onLongPress?: () => void;
}) {
  const { task } = props;
  const { thread } = task;
  const title = botTaskTitle(thread, useSentTaskTitle(thread));
  const { state } = useThreadDot(taskDotThread(task));
  const time = useTimeText(thread.updatedAt, props.now);
  const away = threadPutAway(thread, new Date(props.now).toISOString());
  const label = useTaskLabel(task)({ time, ...away });
  const mark = away.snoozed ? "alarm" : thread.pinnedAt == null ? null : "pin";
  return (
    <NdRow
      leading={<NdStateIcon state={state} />}
      title={title}
      selected={props.selected}
      // One that waits for an answer is as dark as the open one.
      muted={state.dot !== "input"}
      trailing={
        mark === null ? undefined : (
          <NdIcon name={mark} size={ND.smallIcon} tintColorClassName="accent-nd-faint" />
        )
      }
      accessibilityLabel={label}
      onPress={props.onPress}
      {...(props.onLongPress ? { onLongPress: props.onLongPress } : {})}
    />
  );
}

/** A bot's threads: its main conversation, the recent ones, the older ones, then its groups. */
export function BotThreadsList(props: {
  readonly entry: DirectoryBot;
  /** Null where no thread is open behind the list. */
  readonly openThreadId: ThreadId | null;
  readonly onOpenMain: () => void;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
  readonly onOpenArchive: () => void;
  /** Both left out where the threads can only be read. */
  readonly onThreadMenu?: (thread: EnvironmentThreadShell) => void;
  readonly onGroupMenu?: (group: ThreadGroup) => void;
}) {
  const gt = useGT();
  const now = useNowMinuteMs();
  const { entry, openThreadId, onThreadMenu, onGroupMenu } = props;
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const list = useBotTaskList(
    entry,
    botPageTasks(shells, entry.environmentId, entry.bot.id, entry.offline, entry.bot.mainThreadId),
    Infinity,
  );
  const nowIso = new Date(now).toISOString();
  const { recent, older } = splitBotThreads(list.ungrouped, openThreadId, nowIso);
  const [olderLimit, setOlderLimit] = useState(0);
  const count = older.length - olderLimit;
  const row = (task: BotTask) => (
    <BotThreadRow
      key={task.thread.id}
      task={task}
      now={now}
      selected={task.thread.id === openThreadId}
      onPress={() => props.onOpen(task.thread)}
      {...(onThreadMenu ? { onLongPress: () => onThreadMenu(task.thread) } : {})}
    />
  );
  return (
    <>
      <NdRow
        icon="bubble.left"
        title={gt({ context: "a bot's own chat, above its threads" })`Main conversation`}
        selected={entry.bot.mainThreadId === openThreadId}
        muted
        onPress={props.onOpenMain}
      />
      {recent.map(row)}
      {older.slice(0, olderLimit).map(row)}
      {count > 0 ? (
        <NdRow
          icon="clock"
          title={gt`${plural(
            { count },
            {
              one: part`${{ count }} older thread`,
              other: part`${{ count }} older threads`,
            },
          )}`}
          muted
          onPress={() => setOlderLimit(olderLimit + TASK_PAGE_SIZE)}
        />
      ) : null}
      {list.groups.map((group) => (
        <View key={group.key}>
          <DiscussionsSection
            title={group.group.name}
            count={group.tasks.length}
            collapsed={!group.open}
            onPress={() => list.setGroupOpen(group.key, !group.open)}
            {...(onGroupMenu ? { onLongPress: () => onGroupMenu(group.group) } : {})}
          />
          {group.tasks
            .filter((task) => group.open || threadStaysInSight(task, openThreadId, nowIso))
            .map(row)}
        </View>
      ))}
      {count > 0 ? null : (
        <NdRow icon="archivebox" title={gt`Archived threads`} muted onPress={props.onOpenArchive} />
      )}
    </>
  );
}
