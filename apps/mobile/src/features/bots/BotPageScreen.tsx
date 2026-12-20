import { useAtomValue } from "@effect/atom-react";
import { StackActions, type StaticScreenProps, useNavigation } from "@react-navigation/native";
import type { BotThread } from "@yunoo/client-runtime/state/botStatus";
import { BotId, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import { useBotLookup } from "../../state/bot-directory";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { environmentThreadShells } from "../../state/threads";
import { EnvironmentBadge } from "./BotRows";
import {
  type BotTaskState,
  botPageTasks,
  botTaskIsDone,
  botTaskMessage,
  botTaskState,
  botTaskTitle,
  TASK_PAGE_SIZE,
} from "./bot-page.logic";
import { botFaceIsStale, formatBotTime } from "./bots-list.logic";

export type BotPageParams = {
  readonly environmentId: string;
  readonly botId: string;
};

const FACE_SIZE = 96;

const DOT_CLASS: Record<BotTaskState, string> = {
  working: "bg-adaptive-emerald-600-400",
  waiting: "bg-amber-400",
  error: "bg-danger",
  done: "bg-primary",
};

function TaskRow(props: {
  readonly thread: BotThread;
  readonly now: number;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const { thread } = props;
  const message = botTaskMessage(thread);
  const time = formatBotTime({
    at: thread.updatedAt,
    now: props.now,
    locale,
    yesterday: gt({ context: "the day before today, in a list" })`Yesterday`,
  });
  const done = botTaskIsDone(thread);
  const title = botTaskTitle(thread);
  const state = {
    working: gt({ context: "a task's state, read by a screen reader" })`In progress`,
    waiting: gt({ context: "a task's state, read by a screen reader" })`Decision needed`,
    error: gt({ context: "a task's state, read by a screen reader" })`Error`,
    done: gt({ context: "a task's state, read by a screen reader" })`Done`,
  }[botTaskState(thread)];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, state, message, time].filter((part) => part !== "").join(", ")}
      className={cn("flex-row gap-3 px-5 py-3 active:opacity-70", done && "opacity-60")}
      onPress={props.onPress}
    >
      <View className={cn("mt-2 size-3 rounded-full", DOT_CLASS[botTaskState(thread)])} />
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-baseline gap-3">
          <Text numberOfLines={1} className="shrink flex-1 text-lg font-yunoo-bold text-foreground">
            {title}
          </Text>
          <Text className="text-[15px] tabular-nums text-foreground-muted">{time}</Text>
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

function Header(props: { readonly entry: DirectoryBot }) {
  const gt = useGT();
  const navigation = useNavigation();
  const { entry } = props;
  const stale = botFaceIsStale(entry);
  const role = entry.bot.role.trim();
  const params = { environmentId: String(entry.environmentId), botId: String(entry.bot.id) };
  return (
    <View className="items-center gap-2 px-5 pb-6 pt-2">
      <View className={cn(stale && "opacity-50")}>
        <BotFace
          environmentId={entry.environmentId}
          bot={entry.bot}
          mood={entry.mood}
          size={FACE_SIZE}
          still={stale}
          tappable={!stale}
        />
      </View>
      <Text accessibilityRole="header" className="text-4xl font-yunoo-bold text-foreground">
        {entry.bot.name}
      </Text>
      <View className="flex-row flex-wrap items-center justify-center gap-2">
        {role === "" ? null : <Text className="text-lg text-foreground-muted">{role}</Text>}
        <EnvironmentBadge environmentId={entry.environmentId} label={entry.environmentLabel} />
      </View>
      <View className="mt-4 flex-row gap-3">
        <Button
          label={gt`Projects`}
          icon="folder"
          onPress={() => navigation.navigate("BotProjects", params)}
        />
        <Button
          label={gt`Memory`}
          icon="brain"
          onPress={() => navigation.navigate("BotMemory", params)}
        />
      </View>
    </View>
  );
}

function BotPage(props: { readonly entry: DirectoryBot }) {
  const gt = useGT();
  const navigation = useNavigation();
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const now = useNowMinuteMs();
  const { entry } = props;
  const [showAll, setShowAll] = useState(false);
  const allTasks = botPageTasks(shells, entry.environmentId, entry.bot.id, entry.offline);
  const tasks = showAll ? allTasks : allTasks.slice(0, TASK_PAGE_SIZE);
  const name = entry.bot.name;
  return (
    <ScreenScrollView
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingBottom: 32 }}
    >
      <View className={cn(entry.offline && "opacity-55")}>
        <Header entry={entry} />
        <Text accessibilityRole="header" className="px-5 pb-1 text-base text-foreground-muted">
          {gt`Tasks`}
        </Text>
        {tasks.length === 0 ? (
          <Text className="px-5 py-4 text-base text-foreground-muted">
            {gt`${{ name }} has no task yet.`}
          </Text>
        ) : (
          tasks.map((thread) => (
            <TaskRow
              key={thread.id}
              thread={thread}
              now={now}
              onPress={() =>
                navigation.dispatch(
                  StackActions.push("Thread", {
                    environmentId: String(thread.environmentId),
                    threadId: String(thread.id),
                  }),
                )
              }
            />
          ))
        )}
        {showAll || allTasks.length <= TASK_PAGE_SIZE ? null : (
          <View className="px-5 pt-2">
            <Button label={gt`See older tasks`} onPress={() => setShowAll(true)} />
          </View>
        )}
      </View>
    </ScreenScrollView>
  );
}

/** One bot: its face, role and machine, what it works on, and its tasks as chats. */
export function BotPageScreen({ route }: StaticScreenProps<BotPageParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const lookup = useBotLookup(environmentId, BotId.make(route.params.botId));
  const retry = useRetryEnvironment();
  const goBack = () => {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate("Home");
  };
  return (
    <View className="flex-1 bg-screen">
      <AppBar title={lookup.status === "found" ? lookup.entry.bot.name : ""} onBack={goBack} />
      {lookup.status === "found" ? (
        <BotPage entry={lookup.entry} />
      ) : (
        <ScreenScrollView contentInsetAdjustmentBehavior="automatic">
          {lookup.status === "loading" ? (
            <View className="items-center py-10">
              <AppActivityIndicator colorClassName="accent-icon-muted" />
            </View>
          ) : (
            <View className="items-center gap-5 px-8 py-10">
              <Text className="text-center text-xl font-yunoo-bold text-foreground">
                {lookup.status === "unreachable"
                  ? gt`${{ machine: lookup.label }} is not answering.`
                  : lookup.status === "disabled"
                    ? gt`This environment is disabled.`
                    : gt`This bot no longer exists.`}
              </Text>
              <View className="self-center">
                {lookup.status === "unreachable" ? (
                  <Button
                    tone="primary"
                    label={gt`Retry`}
                    onPress={() => void retry(environmentId)}
                  />
                ) : (
                  <Button tone="primary" label={gt`Back to bots`} onPress={goBack} />
                )}
              </View>
            </View>
          )}
        </ScreenScrollView>
      )}
    </View>
  );
}
