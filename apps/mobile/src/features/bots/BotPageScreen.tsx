import { useAtomValue } from "@effect/atom-react";
import {
  StackActions,
  type StaticScreenProps,
  useIsFocused,
  useNavigation,
  useRoute,
} from "@react-navigation/native";
import type { BotTask, BotThread } from "@yunoo/client-runtime/state/botStatus";
import {
  IDLE_THREAD_SELECTION,
  type ThreadSelectionState,
} from "@yunoo/client-runtime/state/thread-selection";
import { BotId, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";

import { BotFace } from "../../components/BotFace";
import { useComposerBottomInset } from "../../components/ComposerSurface";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import { useBotLookup } from "../../state/bot-directory";
import { botEnvironment } from "../../state/bots";
import { SwipeableScrollGateProvider } from "../home/thread-swipe-actions";
import { ThreadUndoNotice } from "../home/ThreadUndoNotice";
import { useDisconnectedEnvironments } from "../connection/useDisconnectedEnvironments";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { useEnvironmentShellReadiness } from "../../state/shell";
import { environmentThreadShells } from "../../state/threads";
import { useRemoteEnvironmentRuntime } from "../../state/use-remote-environment-registry";
import { EnvironmentOfflineComposerBar } from "../threads/EnvironmentOfflineComposerBar";
import { NewTaskFlowProvider } from "../threads/new-task-flow-provider";
import { botTaskFlowKey } from "../threads/new-task-flow-state";
import { ReadOnlyComposerBar } from "../threads/ReadOnlyComposerBar";
import { ThreadScreenHost } from "../threads/ThreadScreenHost";
import { BotProfile } from "../../new-design/bot/BotProfile";
import { useNewFrame } from "../../new-design/frame/new-frame-context";
import { type ThreadGroupActions, useThreadGroupActions } from "../threads/useThreadGroupActions";
import { BotTaskComposer } from "./BotTaskComposer";
import { EnvironmentBadge } from "./BotRows";
import { BotTaskGroups } from "./BotTaskGroups";
import { BotTaskReadOnlyRow, BotTaskRow } from "./BotTaskRow";
import { botMainThread, settleSyncHandoff, type SyncHandoff } from "./bot-home.logic";
import { botPageTasks, showsBotThreads, shownBotThreads, TASK_PAGE_SIZE } from "./bot-page.logic";
import { botFaceIsStale } from "./bots-list.logic";
import { useBotTaskList } from "./useBotTaskList";
import {
  ThreadRowActionsContext,
  ThreadRowSelectionContext,
  useWithoutBotRows,
} from "./useWithoutBotRows";
import { useWithoutBotSelection } from "./useWithoutBotSelection";

export type BotPageParams = {
  readonly environmentId: string;
  readonly botId: string;
  /** Opens with the keyboard up on the composer, as when a chat was just started with this bot. */
  readonly focusComposer?: boolean | undefined;
  /** Opened by a tap on the bot: once its machine has synced, the bot's chat, if any, takes the page's place. */
  readonly openChat?: boolean;
  /** In the new design a bot opens on its profile, and its threads are a page of their own. */
  readonly view?: "threads" | undefined;
};

const FACE_SIZE = 96;
/** How far the page scrolls before its face is gone, hop included. */
const FACE_SCROLLED_AWAY = FACE_SIZE + 24;

type ThreadRoute = ReactNavigation.RootParamList["Thread"];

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

function Header(props: {
  readonly entry: DirectoryBot;
  readonly faceVisible: boolean;
  readonly onNewTask: (() => void) | null;
}) {
  const gt = useGT();
  const newFrame = useNewFrame();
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
          visible={props.faceVisible}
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
      {newFrame ? null : (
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
      )}
    </View>
  );
}

/** The bot's tasks, those at work first, a page at a time, then its thread groups. */
function useBotPageTasks(entry: DirectoryBot) {
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const [showAll, setShowAll] = useState(false);
  const allTasks = botPageTasks(
    shells,
    entry.environmentId,
    entry.bot.id,
    entry.offline,
    entry.bot.mainThreadId,
  );
  const list = useBotTaskList(entry, allTasks, showAll ? Infinity : TASK_PAGE_SIZE);
  return { ...list, showAll: () => setShowAll(true) };
}

/** The face, the actions and the bot's tasks as chats. */
function BotPageContent(props: {
  readonly entry: DirectoryBot;
  /** False once the face is scrolled away or another screen covers the page: it stops moving. */
  readonly faceVisible: boolean;
  readonly onNewTask: (() => void) | null;
  readonly list: ReturnType<typeof useBotPageTasks>;
  readonly groupActions: ThreadGroupActions | null;
  readonly renderTask: (task: BotTask) => ReactNode;
}) {
  const gt = useGT();
  const { entry, list } = props;
  const name = entry.bot.name;
  return (
    <View className={cn(entry.offline && "opacity-55")}>
      <Header entry={entry} faceVisible={props.faceVisible} onNewTask={props.onNewTask} />
      <Text accessibilityRole="header" className="px-5 pb-1 text-base text-foreground-muted">
        {gt`Tasks`}
      </Text>
      {list.ungrouped.length === 0 && list.groups.length === 0 ? (
        <Text className="px-5 py-4 text-base text-foreground-muted">
          {gt`${{ name }} has no task yet.`}
        </Text>
      ) : (
        list.ungrouped.map((task) => <View key={task.thread.id}>{props.renderTask(task)}</View>)
      )}
      {list.hasMore ? (
        <View className="px-5 pt-2">
          <Button label={gt`See older tasks`} onPress={list.showAll} />
        </View>
      ) : null}
      <BotTaskGroups
        groups={list.groups}
        actions={props.groupActions}
        onSetOpen={list.setGroupOpen}
        renderTask={props.renderTask}
      />
    </View>
  );
}

/**
 * The page's scroll: the tasks with the swipe actions, the menu and the selection of the thread
 * list, or, while the machine does not answer, rows that only open.
 */
function BotPageScroll(props: {
  readonly entry: DirectoryBot;
  readonly onNewTask: (() => void) | null;
  readonly interactive: boolean;
  /** How far the composer, or what stands in for it, rises above the bottom. */
  readonly composerInset: number;
  readonly scroll: ComponentProps<typeof ScreenScrollView>;
}) {
  const navigation = useNavigation();
  const now = useNowMinuteMs();
  const list = useBotPageTasks(props.entry);
  const groupActions = useThreadGroupActions(props.entry.environmentId);
  const [selection, setSelection] = useState<ThreadSelectionState>(IDLE_THREAD_SELECTION);
  const openThread = (params: ThreadRoute) =>
    navigation.dispatch(StackActions.push("Thread", params));
  const focused = useIsFocused();
  const [faceInView, setFaceInView] = useState(true);
  const rows = useWithoutBotRows({
    onOpenThread: openThread,
    onScroll: (event) => setFaceInView(event.nativeEvent.contentOffset.y < FACE_SCROLLED_AWAY),
  });
  const threadSelection = useWithoutBotSelection({
    selection,
    onSelectionChange: setSelection,
    threads: shownBotThreads(list),
    visible: props.interactive,
    now,
    actions: rows.actions,
    closeOpenSwipe: rows.closeOpenSwipe,
  });
  if (!props.interactive) {
    return (
      <ScreenScrollView {...props.scroll}>
        <BotPageContent
          entry={props.entry}
          faceVisible={focused}
          onNewTask={props.onNewTask}
          list={list}
          groupActions={null}
          renderTask={(task) => (
            <BotTaskReadOnlyRow
              task={task}
              now={now}
              groupActions={null}
              onPress={() =>
                openThread({
                  environmentId: String(task.thread.environmentId),
                  threadId: String(task.thread.id),
                })
              }
            />
          )}
        />
      </ScreenScrollView>
    );
  }
  return (
    <>
      <ThreadRowActionsContext value={rows.actions}>
        <ThreadRowSelectionContext value={threadSelection.rows}>
          <SwipeableScrollGateProvider enabled={rows.swipeEnabled}>
            <GestureDetector gesture={rows.scrollGesture}>
              <ScreenScrollView
                {...props.scroll}
                {...rows.scrollGateHandlers}
                scrollEventThrottle={16}
              >
                <BotPageContent
                  entry={props.entry}
                  faceVisible={focused && faceInView}
                  onNewTask={props.onNewTask}
                  list={list}
                  groupActions={groupActions}
                  renderTask={(task) => (
                    <BotTaskRow task={task} now={now} groupActions={groupActions} />
                  )}
                />
              </ScreenScrollView>
            </GestureDetector>
          </SwipeableScrollGateProvider>
        </ThreadRowSelectionContext>
      </ThreadRowActionsContext>
      <ThreadUndoNotice
        visible
        showLoadPill={false}
        minBottom={props.composerInset + 8}
        onOpenThread={openThread}
        onClearanceChange={() => {}}
        selectionBar={threadSelection.selectionBar}
      />
    </>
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
      <BotPageScroll
        entry={props.entry}
        onNewTask={null}
        interactive={false}
        composerInset={0}
        scroll={{
          contentInsetAdjustmentBehavior: "automatic",
          showsVerticalScrollIndicator: false,
          contentContainerStyle: { paddingBottom: 32 },
        }}
      />
      {props.bar}
    </View>
  );
}

/** In place of the composer while the bot's machine sends its threads: sending could start a second chat. */
function BotPageSyncBar(props: { readonly bottomInset: number }) {
  const gt = useGT();
  return (
    <View className="px-3 pt-1.5" style={{ paddingBottom: props.bottomInset + 6 }}>
      <ReadOnlyComposerBar>
        <Text accessible className="min-w-0 flex-1 py-1 text-sm text-foreground-secondary">
          {gt({
            context: "the bot's machine is sending its threads; sending waits for it",
          })`Syncing…`}
        </Text>
      </ReadOnlyComposerBar>
    </View>
  );
}

function BotPageComposerNotice(props: {
  readonly entry: DirectoryBot;
  readonly reason: "project" | "model";
}) {
  const gt = useGT();
  const bottomInset = useComposerBottomInset();
  const [barHeight, setBarHeight] = useState(0);
  const { entry } = props;
  const name = entry.bot.name;
  const machine = entry.environmentLabel;
  return (
    <View className="flex-1">
      <BotPageScroll
        entry={entry}
        onNewTask={null}
        interactive
        composerInset={barHeight}
        scroll={{
          contentInsetAdjustmentBehavior: "automatic",
          showsVerticalScrollIndicator: false,
          contentContainerStyle: { paddingBottom: 32 },
        }}
      />
      <View
        className="px-3 pt-1.5"
        style={{ paddingBottom: bottomInset + 6 }}
        onLayout={(event) => setBarHeight(event.nativeEvent.layout.height)}
      >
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
  readonly openChat: boolean;
}) {
  const route = useRoute();
  const navigation = useNavigation();
  const { synced } = useEnvironmentShellReadiness(props.entry.environmentId);
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  // Sending before the threads are known could start a second chat with the bot.
  const [handoff, setHandoff] = useState<SyncHandoff>(
    props.openChat && !synced ? "waiting" : "settled",
  );
  const [home, setHome] = useState<BotThread | null>(null);
  const next = settleSyncHandoff(handoff, synced, () =>
    botMainThread(shells, props.entry.environmentId, props.entry.bot.mainThreadId),
  );
  if (next.state !== handoff) {
    setHandoff(next.state);
    setHome(next.chat);
  }
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the bot's chat, found when the machine synced, takes the place of the page the tap opened
  useEffect(() => {
    if (home === null) return;
    navigation.dispatch(
      StackActions.replace("Thread", {
        environmentId: String(home.environmentId),
        threadId: String(home.id),
      }),
    );
  }, [home, navigation]);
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
  if (!synced) {
    return (
      <BotPageReadOnly
        entry={entry}
        header={props.header}
        bar={<BotPageSyncBar bottomInset={bottomInset} />}
      />
    );
  }
  return (
    <NewTaskFlowProvider
      flowKey={botTaskFlowKey(route.key, {
        environmentId: String(entry.environmentId),
        botId: String(entry.bot.id),
      })}
      botId={entry.bot.id}
    >
      <ThreadScreenHost>
        <BotTaskComposer
          entry={entry}
          header={props.header}
          focusOnOpen={props.focusComposer}
          renderUnavailable={(reason) => <BotPageComposerNotice entry={entry} reason={reason} />}
          renderBody={({ headerInset, bottomInset: composerInset, focusComposer }) => (
            <BotPageScroll
              entry={entry}
              onNewTask={focusComposer}
              interactive
              composerInset={composerInset}
              scroll={{
                contentInsetAdjustmentBehavior: "never",
                keyboardDismissMode: "on-drag",
                keyboardShouldPersistTaps: "handled",
                showsVerticalScrollIndicator: false,
                style: { flex: 1 },
                contentContainerStyle: {
                  paddingTop: headerInset,
                  paddingBottom: composerInset + 24,
                },
              }}
            />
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
  // The server refuses the other devices too.
  const canEdit =
    useAtomValue(botEnvironment.setPicture.permissionAtom(environmentId)) &&
    lookup.status === "found" &&
    !lookup.entry.offline;
  const newFrame = useNewFrame();
  const openEdit = () => {
    const params = { environmentId: route.params.environmentId, botId: route.params.botId };
    if (newFrame) navigation.navigate("EditBotPage", params);
    else navigation.navigate("EditBot", params);
  };
  if (newFrame && lookup.status === "found" && !showsBotThreads(route.params)) {
    return (
      <BotProfile
        key={`${environmentId}:${route.params.botId}`}
        entry={lookup.entry}
        onEdit={canEdit ? openEdit : null}
        onBack={goBack}
      />
    );
  }
  const header = (
    <AppBar
      title={lookup.status === "found" ? lookup.entry.bot.name : ""}
      onBack={goBack}
      {...(canEdit
        ? {
            actions: [
              {
                accessibilityLabel: gt({
                  context: "button, changes a bot's name, role and face",
                })`Edit`,
                icon: "pencil",
                onPress: openEdit,
              },
            ],
          }
        : {})}
    />
  );
  if (lookup.status === "found") {
    return (
      <BotPage
        key={`${environmentId}:${route.params.botId}`}
        entry={lookup.entry}
        header={header}
        focusComposer={route.params.focusComposer === true}
        openChat={route.params.openChat === true}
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
