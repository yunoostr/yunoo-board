import { useAtomValue } from "@effect/atom-react";
import {
  StackActions,
  type StaticScreenProps,
  useNavigation,
  useRoute,
} from "@react-navigation/native";
import type { BotThread } from "@yunoo/client-runtime/state/botStatus";
import { BotId, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { useComposerBottomInset } from "../../components/ComposerSurface";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import { useBotLookup } from "../../state/bot-directory";
import { useDisconnectedEnvironments } from "../connection/useDisconnectedEnvironments";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { environmentThreadShells } from "../../state/threads";
import { useRemoteEnvironmentRuntime } from "../../state/use-remote-environment-registry";
import { EnvironmentOfflineComposerBar } from "../threads/EnvironmentOfflineComposerBar";
import { NewTaskFlowProvider } from "../threads/new-task-flow-provider";
import { botTaskFlowKey } from "../threads/new-task-flow-state";
import { ReadOnlyComposerBar } from "../threads/ReadOnlyComposerBar";
import { ThreadScreenHost } from "../threads/ThreadScreenHost";
import { BotTaskComposer } from "./BotTaskComposer";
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
  /** Opens with the keyboard up on the composer, as when a chat was just started with this bot. */
  readonly focusComposer?: boolean;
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

function HeaderAction(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      className="min-w-0 flex-1 items-center gap-2 rounded-2xl bg-subtle px-2 py-4 active:opacity-70"
      onPress={props.onPress}
    >
      <SymbolView
        name={props.icon}
        size={22}
        tintColorClassName="accent-primary-text"
        type="monochrome"
      />
      <Text numberOfLines={1} className="text-base font-yunoo-medium text-foreground">
        {props.label}
      </Text>
    </Pressable>
  );
}

function Header(props: { readonly entry: DirectoryBot; readonly onNewTask: (() => void) | null }) {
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
      <View className="mt-4 w-full flex-row gap-3">
        {props.onNewTask === null ? null : (
          <HeaderAction icon="bubble.left" label={gt`New task`} onPress={props.onNewTask} />
        )}
        <HeaderAction
          icon="folder"
          label={gt`Projects`}
          onPress={() => navigation.navigate("BotProjects", params)}
        />
        <HeaderAction
          icon="brain"
          label={gt`Memory`}
          onPress={() => navigation.navigate("BotMemory", params)}
        />
      </View>
    </View>
  );
}

/** The face, the actions and the bot's tasks as chats. */
function BotPageContent(props: {
  readonly entry: DirectoryBot;
  readonly onNewTask: (() => void) | null;
}) {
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
    <View className={cn(entry.offline && "opacity-55")}>
      <Header entry={entry} onNewTask={props.onNewTask} />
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
  );
}

/** The page of a bot whose machine does not answer: what it last was, and a bar that only reads. */
function BotPageReadOnly(props: {
  readonly entry: DirectoryBot;
  readonly header: ReactNode;
  readonly bar: ReactNode;
}) {
  return (
    <View className="flex-1 bg-screen">
      {props.header}
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 32 }}
      >
        <BotPageContent entry={props.entry} onNewTask={null} />
      </ScreenScrollView>
      {props.bar}
    </View>
  );
}

function BotPageComposerNotice(props: {
  readonly entry: DirectoryBot;
  readonly reason: "project" | "model";
}) {
  const gt = useGT();
  const bottomInset = useComposerBottomInset();
  const { entry } = props;
  const name = entry.bot.name;
  const machine = entry.environmentLabel;
  return (
    <View className="flex-1">
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 32 }}
      >
        <BotPageContent entry={entry} onNewTask={null} />
      </ScreenScrollView>
      <View className="px-3 pt-1.5" style={{ paddingBottom: bottomInset + 6 }}>
        <ReadOnlyComposerBar>
          <Text accessible className="min-w-0 flex-1 py-1 text-sm text-foreground-secondary">
            {props.reason === "project"
              ? gt`${{ name }} has no project to work in on ${{ machine }}.`
              : gt`${{ machine }} has no model available.`}
          </Text>
        </ReadOnlyComposerBar>
      </View>
    </View>
  );
}

function BotPage(props: {
  readonly entry: DirectoryBot;
  readonly header: ReactNode;
  readonly focusComposer: boolean;
}) {
  const route = useRoute();
  const bottomInset = useComposerBottomInset();
  const { entry } = props;
  const connectionState = useRemoteEnvironmentRuntime(entry.environmentId)?.connectionState;
  const disconnected =
    useDisconnectedEnvironments([
      { environmentId: entry.environmentId, connectionState: connectionState ?? "offline" },
    ]).length > 0;
  if (disconnected) {
    return (
      <BotPageReadOnly
        entry={entry}
        header={props.header}
        bar={
          <EnvironmentOfflineComposerBar
            environmentId={entry.environmentId}
            label={entry.environmentLabel}
            contentMaxWidth={undefined}
            bottomInset={bottomInset}
          />
        }
      />
    );
  }
  return (
    <NewTaskFlowProvider flowKey={botTaskFlowKey(route.key)} botId={entry.bot.id}>
      <ThreadScreenHost>
        <BotTaskComposer
          entry={entry}
          header={props.header}
          focusOnOpen={props.focusComposer}
          renderUnavailable={(reason) => <BotPageComposerNotice entry={entry} reason={reason} />}
          renderBody={({ headerInset, bottomInset: composerInset, focusComposer }) => (
            <ScreenScrollView
              contentInsetAdjustmentBehavior="never"
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingTop: headerInset, paddingBottom: composerInset + 24 }}
            >
              <BotPageContent entry={entry} onNewTask={focusComposer} />
            </ScreenScrollView>
          )}
        />
      </ThreadScreenHost>
    </NewTaskFlowProvider>
  );
}

/** One bot: its face, role and machine, what it works on, its tasks as chats, and a composer for the next. */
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
  const header = (
    <AppBar title={lookup.status === "found" ? lookup.entry.bot.name : ""} onBack={goBack} />
  );
  if (lookup.status === "found") {
    return (
      <BotPage
        entry={lookup.entry}
        header={header}
        focusComposer={route.params.focusComposer === true}
      />
    );
  }
  return (
    <View className="flex-1 bg-screen">
      {header}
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
    </View>
  );
}
