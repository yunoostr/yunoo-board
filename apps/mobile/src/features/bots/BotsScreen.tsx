import { useAtomValue } from "@effect/atom-react";
import type { ThreadSelectionState } from "@yunoo/client-runtime/state/thread-selection";
import { useGT } from "gt-react-native";
import { use, useEffect, useLayoutEffect, useRef, useState } from "react";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { Platform, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { useNewFrame } from "../../new-design/frame/new-frame-context";
import { useFrameScrollToTop } from "../../new-design/frame/scroll-to-top";
import { useActiveNewTask } from "../../state/active-new-task";
import { useCollapsedKeys } from "../../state/collapsed-keys";
import { useBotDirectory } from "../../state/bot-directory";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { useEnvironmentScope } from "../../state/environment-scope";
import { environmentThreadShells } from "../../state/threads";
import { FabTopContext } from "../home/FabScrollContext";
import {
  holdLaunchSplashForHomeRows,
  settleLaunchSplashHomeRows,
} from "../home/home-launch-splash";
import { ThreadListFilters } from "../home/ThreadListFilters";
import { ThreadUndoNotice } from "../home/ThreadUndoNotice";
import { SwipeableScrollGateProvider } from "../home/thread-swipe-actions";
import { useAndroidFloatingTabs } from "../settings/appearance/AppearancePreferencesProvider";
import { useJumpShortcuts } from "../keyboard/threadKeyboardShortcuts";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { useListScrollAnchor } from "../threads/thread-list-scroll-anchor";
import { requestThreadMessageJump } from "../threads/threadMessageJump";
import { ThreadListV2ShowMoreRow } from "../threads/thread-list-v2-items";
import { useSidebarRowThreadKey } from "../threads/useSidebarRowThreadKey";
import { BotGroupHeader, BotRow } from "./BotRows";
import { EnvironmentDisconnectedBanners } from "./EnvironmentDisconnectedBanners";
import { EnvironmentScopeBar } from "./EnvironmentScopeBar";
import { buildBotsListItems, type BotsListItem, WITHOUT_BOT_COLLAPSE_KEY } from "./bots-list.logic";
import type { BotsProjectFilter } from "./useBotsProjectFilter";
import { useBotsSearch } from "./useBotsSearch";
import {
  useWithoutBotRows,
  useWithoutBotSection,
  ThreadRowActionsContext,
  ThreadRowSelectionContext,
} from "./useWithoutBotRows";
import { useWithoutBotSelection } from "./useWithoutBotSelection";
import { WithoutBotHeader, WithoutBotPendingRow, WithoutBotThreadRow } from "./WithoutBotRows";

const ANDROID_LIST_TOP_SPACER_HEIGHT = 16;

/** The Bots tab: the first bot large, then every bot as a contact, in the desktop's groups and order. */
export function BotsScreen(props: {
  /** False while a chat or another tab covers the list, so no face keeps animating under it. */
  readonly visible: boolean;
  /** What the header's search field holds; blank shows the whole list. */
  readonly searchQuery: string;
  /** The project the threads without a bot are narrowed to. */
  readonly projectFilter: BotsProjectFilter;
  readonly selection: ThreadSelectionState;
  readonly onSelectionChange: (
    next: ThreadSelectionState | ((current: ThreadSelectionState) => ThreadSelectionState),
  ) => void;
  /** Tells the header whether there is a thread to select. */
  readonly onHasSelectableThreadsChange: (hasSelectableThreads: boolean) => void;
  readonly onOpenThread: (params: ReactNavigation.RootParamList["Thread"]) => void;
  readonly onOpenBot: (params: { environmentId: string; botId: string }) => void;
}) {
  const gt = useGT();
  const { environmentId: selection } = useEnvironmentScope();
  const directory = useBotDirectory(selection);
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const { collapsed, toggle } = useCollapsedKeys("botGroupsCollapsed");
  const nowMs = useNowMinuteMs();
  const [viewableKeys, setViewableKeys] = useState<ReadonlySet<string>>(new Set());
  const onViewableItemsChanged = (info: {
    readonly viewableItems: ReadonlyArray<{ readonly key: string; readonly isViewable: boolean }>;
  }) =>
    setViewableKeys(
      new Set(info.viewableItems.filter((token) => token.isViewable).map((token) => token.key)),
    );
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const workspace = useWorkspaceTabControls();
  // Its header has the same filters, on both platforms.
  const newFrame = useNewFrame();
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const listRef = useRef<LegendListRef>(null);
  useFrameScrollToTop(
    () => void listRef.current?.scrollToOffset({ offset: -contentTopInset, animated: true }),
  );
  const [noticeClearance, setNoticeClearance] = useState(0);
  const searching = props.searchQuery.trim().length > 0;
  // The list's position outside a search, which a shorter list of results clamps.
  const restingOffset = useRef(0);
  const wasSearching = useRef(searching);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- puts the list back where it was once a search ends, which its shorter results had moved
  useEffect(() => {
    if (wasSearching.current && !searching) {
      void listRef.current?.scrollToOffset({ offset: restingOffset.current, animated: false });
    }
    wasSearching.current = searching;
  }, [searching]);
  const rememberOffset = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!searching) restingOffset.current = event.nativeEvent.contentOffset.y;
  };
  const rows = useWithoutBotRows({ onOpenThread: props.onOpenThread, onScroll: rememberOffset });
  const { section, showMore } = useWithoutBotSection(
    selection,
    collapsed.has(WITHOUT_BOT_COLLAPSE_KEY),
    props.projectFilter,
    searching,
  );
  const search = useBotsSearch({
    query: props.searchQuery,
    selection,
    filter: props.projectFilter,
    directory,
  });
  const items = buildBotsListItems(directory, collapsed, section, search);
  // The thread open next to the list, on a wide screen, as the old list highlighted it.
  const primaryColumn = use(NativePrimaryColumnContext);
  const activeNewTask = useActiveNewTask();
  const sidebarRowThreadKey = useSidebarRowThreadKey(primaryColumn?.selectedThreadKey ?? null);
  const selectedThreadKey = activeNewTask ? null : sidebarRowThreadKey;
  const fabTop = use(FabTopContext);
  // A hidden list gets no layout, so it never reports its rows as laid out.
  const hasRowsToLayOut =
    props.visible && items.some((item) => item.type === "bot" || item.type === "thread");
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- holds the native launch splash, which is outside React, until the rows are laid out or this list unmounts; a layout effect runs before the splash hides in this commit
  useLayoutEffect(
    () => (hasRowsToLayOut ? holdLaunchSplashForHomeRows() : undefined),
    [hasRowsToLayOut],
  );
  const visibleThreads = items.flatMap((item) => (item.type === "thread" ? [item.thread] : []));
  const { onHasSelectableThreadsChange } = props;
  const hasVisibleThreads = visibleThreads.length > 0;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- mirrors whether a thread can be selected up to the header's filter menu
  useEffect(() => {
    onHasSelectableThreadsChange(hasVisibleThreads);
  }, [hasVisibleThreads, onHasSelectableThreadsChange]);
  const threadSelection = useWithoutBotSelection({
    selection: props.selection,
    onSelectionChange: props.onSelectionChange,
    threads: visibleThreads,
    visible: props.visible,
    now: nowMs,
    actions: rows.actions,
    closeOpenSwipe: rows.closeOpenSwipe,
  });
  const jumpTargets = items.filter((item) => item.type === "thread" || item.type === "pending");
  useJumpShortcuts(
    jumpTargets,
    (target) => {
      if (target.type === "pending") rows.actions.openPendingTask(target.task);
      else {
        if (target.match?.messageId) {
          requestThreadMessageJump(
            scopedThreadKey(target.thread.environmentId, target.thread.id),
            target.match.messageId,
          );
        }
        rows.actions.openThread(target.thread);
      }
    },
    props.visible,
  );
  const { bindContainer, maintainVisibleContentPosition } = useListScrollAnchor(
    items,
    props.visible && !searching && !threadSelection.selectionMode,
    selection,
    props.projectFilter.selectedKey,
    () => listRef.current?.getState(),
  );
  const labels = new Map(directory.blocks.map((block) => [block.environmentId, block.label]));
  const bottomPadding = Math.max(
    noticeClearance,
    Platform.OS === "ios"
      ? Math.max(insets.bottom, 24, workspace?.bottomClearance ?? 0)
      : floatingTabsEnabled && workspace
        ? workspace.bottomClearance
        : Math.max(insets.bottom, 16, (fabTop ?? 0) + 12),
  );

  const opener = (entry: DirectoryBot) => () =>
    props.onOpenBot({ environmentId: String(entry.environmentId), botId: String(entry.bot.id) });

  const renderItem = ({ item }: { readonly item: BotsListItem }) => {
    switch (item.type) {
      case "bot":
        return (
          <BotRow
            entry={item.bot}
            showEnvironment={directory.showEnvironment}
            visible={props.visible && viewableKeys.has(item.key)}
            now={nowMs}
            onPress={opener(item.bot)}
          />
        );
      case "group":
        return (
          <BotGroupHeader
            name={item.name}
            count={item.count}
            collapsed={item.collapsed}
            environmentId={item.environmentId}
            environmentLabel={
              item.environmentId === null ? null : (labels.get(item.environmentId) ?? null)
            }
            onPress={() => toggle(item.key.slice("group:".length))}
          />
        );
      case "threads-header":
        return (
          <WithoutBotHeader
            count={item.count}
            collapsed={item.collapsed}
            searching={item.searching}
            onPress={() => toggle(WITHOUT_BOT_COLLAPSE_KEY)}
          />
        );
      case "thread":
        return (
          <WithoutBotThreadRow
            thread={item.thread}
            now={nowMs}
            showEnvironment={directory.showEnvironment}
            selected={
              scopedThreadKey(item.thread.environmentId, item.thread.id) === selectedThreadKey
            }
            bot={item.bot}
            match={item.match}
            searchQuery={search?.query ?? ""}
          />
        );
      case "show-more":
        return (
          <ThreadListV2ShowMoreRow
            hiddenCount={item.hiddenCount}
            {...(item.state === null ? {} : { state: item.state })}
            onPress={showMore}
          />
        );
      case "no-threads":
        return (
          <EmptyState
            variant="plain"
            title={gt`No threads in ${{ name: item.project }}`}
            detail={gt`Choose another project or create a new task.`}
          />
        );
      case "pending":
        return <WithoutBotPendingRow task={item.task} now={nowMs} />;
      case "no-results": {
        const query = item.query;
        return item.status === "searching" ? (
          <EmptyState
            variant="plain"
            title={gt`Searching thread messages…`}
            detail={gt`Looking for "${{ query }}" in messages.`}
          />
        ) : item.status === "failed" ? (
          <EmptyState
            variant="plain"
            title={gt`Search failed`}
            detail={gt`Couldn't search messages for "${{ query }}". Change the search to try again.`}
          />
        ) : (
          <AppText className="px-8 py-8 text-center text-base text-foreground-muted">
            {gt`No results for “${{ query }}”`}
          </AppText>
        );
      }
      case "loading":
        return (
          <View className="items-center py-10">
            <AppActivityIndicator colorClassName="accent-icon-muted" />
          </View>
        );
      case "silent":
        return (
          <AppText className="px-8 py-8 text-center text-base text-foreground-muted">
            {gt`No bots to show for now.`}
          </AppText>
        );
      case "empty":
        return (
          <EmptyState
            variant="plain"
            title={gt`No bots yet.`}
            detail={gt`Create one here or on the desktop.`}
          />
        );
    }
  };

  return (
    <View className={cn("flex-1", Platform.OS === "android" ? "bg-header" : "bg-screen")}>
      <ScreenContent surface="screen">
        <View
          ref={bindContainer}
          className={cn("flex-1", Platform.OS !== "android" && "bg-screen")}
        >
          <ThreadRowActionsContext value={rows.actions}>
            <ThreadRowSelectionContext value={threadSelection.rows}>
              <SwipeableScrollGateProvider enabled={rows.swipeEnabled}>
                <GestureDetector gesture={rows.scrollGesture}>
                  <LegendList
                    ref={listRef}
                    data={items}
                    keyExtractor={(item) => item.key}
                    renderItem={renderItem}
                    extraData={{
                      viewableKeys,
                      visible: props.visible,
                      nowMs,
                      showEnvironment: directory.showEnvironment,
                      shells,
                      section,
                      search,
                      selectedThreadKey,
                      threadSelection: threadSelection.rows,
                    }}
                    maintainVisibleContentPosition={maintainVisibleContentPosition}
                    onViewableItemsChanged={onViewableItemsChanged}
                    onLoad={settleLaunchSplashHomeRows}
                    estimatedItemSize={72}
                    drawDistance={1_000}
                    getItemType={(item) => item.type}
                    recycleItems
                    renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
                    ListHeaderComponent={
                      <>
                        {Platform.OS === "ios" ? null : (
                          <View style={{ height: ANDROID_LIST_TOP_SPACER_HEIGHT }} />
                        )}
                        <EnvironmentScopeBar />
                        <EnvironmentDisconnectedBanners />
                        {Platform.OS === "ios" && workspace && !newFrame ? (
                          <ThreadListFilters
                            gutter={0}
                            projects={props.projectFilter.choices}
                            selectedProjectKey={props.projectFilter.selectedKey}
                            onProjectChange={props.projectFilter.setProjectKey}
                            selectionActive={threadSelection.selectionMode}
                            onToggleSelectionMode={
                              hasVisibleThreads || threadSelection.selectionMode
                                ? () =>
                                    threadSelection.selectionMode
                                      ? threadSelection.cancelSelection()
                                      : threadSelection.startSelection()
                                : undefined
                            }
                          />
                        ) : null}
                      </>
                    }
                    style={{ flex: 1 }}
                    automaticallyAdjustsScrollIndicatorInsets={Platform.OS === "ios"}
                    contentInsetAdjustmentBehavior="never"
                    contentInset={Platform.OS === "ios" ? { top: contentTopInset } : undefined}
                    showsVerticalScrollIndicator={false}
                    keyboardDismissMode="on-drag"
                    keyboardShouldPersistTaps="handled"
                    {...rows.scrollGateHandlers}
                    scrollEventThrottle={16}
                    contentContainerStyle={{ paddingBottom: bottomPadding }}
                  />
                </GestureDetector>
              </SwipeableScrollGateProvider>
            </ThreadRowSelectionContext>
          </ThreadRowActionsContext>
        </View>
      </ScreenContent>
      <ThreadUndoNotice
        visible={props.visible}
        onOpenThread={props.onOpenThread}
        onClearanceChange={setNoticeClearance}
        selectionBar={threadSelection.selectionBar}
      />
    </View>
  );
}
