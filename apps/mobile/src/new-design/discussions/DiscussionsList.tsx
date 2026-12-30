import { useAtomValue } from "@effect/atom-react";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { useNavigation } from "@react-navigation/native";
import type { ThreadSelectionState } from "@yunoo/client-runtime/state/thread-selection";
import * as Haptics from "expo-haptics";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Platform,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { useOpenBotChat } from "../../features/bots/bot-home";
import {
  type BotsListItem,
  buildBotsListItems,
  WITHOUT_BOT_COLLAPSE_KEY,
} from "../../features/bots/bots-list.logic";
import type { BotsProjectFilter } from "../../features/bots/useBotsProjectFilter";
import { useBotsSearch } from "../../features/bots/useBotsSearch";
import {
  ThreadRowActionsContext,
  ThreadRowSelectionContext,
  useWithoutBotRows,
  useWithoutBotSection,
} from "../../features/bots/useWithoutBotRows";
import { useWithoutBotSelection } from "../../features/bots/useWithoutBotSelection";
import { WithoutBotPendingRow, WithoutBotThreadRow } from "../../features/bots/WithoutBotRows";
import { useDisconnectedEnvironments } from "../../features/connection/useDisconnectedEnvironments";
import {
  holdLaunchSplashForHomeRows,
  settleLaunchSplashHomeRows,
} from "../../features/home/home-launch-splash";
import { useHostPressureWarning } from "../../features/home/HostPressurePill";
import { SwipeableScrollGateProvider } from "../../features/home/thread-swipe-actions";
import { ThreadUndoNotice } from "../../features/home/ThreadUndoNotice";
import { useJumpShortcuts } from "../../features/keyboard/threadKeyboardShortcuts";
import { useWorkspaceTabControls } from "../../features/layout/workspace/WorkspaceTabsContext";
import { useListScrollAnchor } from "../../features/threads/thread-list-scroll-anchor";
import { requestThreadMessageJump } from "../../features/threads/threadMessageJump";
import { useNowMinuteMs } from "../../lib/clock";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useStableCallback } from "../../lib/useStableCallback";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { type DirectoryBot, directoryBots, isSelected } from "../../state/bot-directory.logic";
import { useCollapsedKeys } from "../../state/collapsed-keys";
import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentThreadShells } from "../../state/threads";
import type { FrameHeaderItem } from "../frame/header-items";
import { useFrameScrollToTop } from "../frame/scroll-to-top";
import { SpaceNoticeSlot } from "../spaces/SpaceNoticeSlot";
import { BotActionsSheet } from "./BotActionsSheet";
import {
  DiscussionRow,
  DiscussionsMoreRow,
  DiscussionsNote,
  DiscussionsSection,
  DiscussionsSpace,
  DiscussionThreadRow,
} from "./DiscussionRows";
import {
  botIdOfTask,
  discussionItems,
  type DiscussionItem,
  itemsBySpace,
  withBotTasks,
} from "./discussions.logic";
import { useDiscussionsSpace } from "./discussions-space";
import {
  AwayMachinesRow,
  type HostPressureWarning,
  MachinePressureRow,
  MachinePressureSheet,
} from "./MachineNotices";
import { NewDesignNote } from "./NewDesignNote";
import { SearchRow, useSearchRowHeight } from "./SearchRow";

/** Room between the last row and the fade above the bottom icons. */
const FOOT = 14;

export interface DiscussionsSearchRow {
  /** The header has the field. */
  readonly open: boolean;
  readonly label: string;
  readonly placeholder: string;
  readonly items: ReadonlyArray<FrameHeaderItem>;
  readonly onOpen: () => void;
}

/**
 * The bots in the owner's order and groups, then the threads without a bot, with what is wrong
 * with the machines above them all.
 */
export function DiscussionsList(props: {
  /** False while a chat or another page covers the list, so no face keeps moving under it. */
  readonly visible: boolean;
  /** What the search field holds; blank shows the whole list. */
  readonly query: string;
  readonly search: DiscussionsSearchRow;
  readonly projectFilter: BotsProjectFilter;
  readonly selection: ThreadSelectionState;
  readonly onSelectionChange: (
    next: ThreadSelectionState | ((current: ThreadSelectionState) => ThreadSelectionState),
  ) => void;
  /** Tells the filter menu whether there is a thread to select. */
  readonly onHasThreadsChange: (hasThreads: boolean) => void;
  readonly onOpenThread: (params: ReactNavigation.RootParamList["Thread"]) => void;
}) {
  const gt = useGT();
  const { projectFilter, visible } = props;
  const searching = props.query.trim() !== "";
  const navigation = useNavigation();
  const space = useDiscussionsSpace(searching);
  const { directory, selection, titled } = space;
  const scopeKey = selection?.join(" ") ?? null;
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const { collapsed, toggle } = useCollapsedKeys("botGroupsCollapsed");
  const now = useNowMinuteMs();
  const listRef = useRef<LegendListRef>(null);
  const [viewableKeys, setViewableKeys] = useState<ReadonlySet<string>>(new Set());

  // The search is above the first row: at rest, the list is scrolled by just its height.
  const searchHeight = useSearchRowHeight();
  const [initialOffset] = useState(searchHeight);
  const windowHeight = useWindowDimensions().height;
  const [height, setHeight] = useState(windowHeight);
  useFrameScrollToTop(
    () => void listRef.current?.scrollToOffset({ offset: searchHeight, animated: true }),
  );
  // Where the list was before a search, whose shorter results move it.
  const restingOffset = useRef(searchHeight);
  const wasSearching = useRef(false);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- moves the native list, once a search starts or ends: to its results, then back to where it was
  useEffect(() => {
    if (wasSearching.current === props.search.open) return;
    wasSearching.current = props.search.open;
    void listRef.current?.scrollToOffset({
      offset: props.search.open ? searchHeight : Math.max(searchHeight, restingOffset.current),
      animated: false,
    });
  }, [props.search.open, searchHeight]);
  const rows = useWithoutBotRows({
    onOpenThread: props.onOpenThread,
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!props.search.open) restingOffset.current = event.nativeEvent.contentOffset.y;
    },
  });

  const { section, showMore } = useWithoutBotSection(
    selection,
    collapsed.has(WITHOUT_BOT_COLLAPSE_KEY),
    projectFilter,
    searching,
    { thread: space.isThreadHere, pending: space.isPendingHere },
  );
  const search = useBotsSearch({
    query: props.query,
    selection,
    filter: projectFilter,
    directory,
  });
  const pressure = useHostPressureWarning();
  const away = useDisconnectedEnvironments(
    space.environments.filter(({ environmentId }) => isSelected(selection, environmentId)),
  );
  const preferences = useAtomValue(mobilePreferencesAtom);
  const items = discussionItems({
    // The splash waits for the preferences, so the note is there from the first frame or never.
    newDesignNote:
      AsyncResult.isSuccess(preferences) && preferences.value.newDesignNoticeSeen !== true,
    items: searching
      ? buildBotsListItems(directory, collapsed, section, search)
      : withBotTasks(section, (without) =>
          titled
            ? itemsBySpace(directory, collapsed, without)
            : buildBotsListItems(directory, collapsed, without),
        ),
    pressure: pressure !== null,
    away,
    searching,
  });

  // A hidden list gets no layout, so it never reports its rows as laid out.
  const hasRowsToLayOut =
    visible && items.some((item) => item.type === "bot" || item.type === "thread");
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- holds the native launch splash, which is outside React, until the rows are laid out or this list unmounts; a layout effect runs before the splash hides in this commit
  useLayoutEffect(
    () => (hasRowsToLayOut ? holdLaunchSplashForHomeRows() : undefined),
    [hasRowsToLayOut],
  );

  const threads = items.flatMap((item) => (item.type === "thread" ? [item.thread] : []));
  const { onHasThreadsChange } = props;
  const hasThreads = threads.length > 0;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- mirrors whether a thread can be selected up to the filter menu
  useEffect(() => {
    onHasThreadsChange(hasThreads);
  }, [hasThreads, onHasThreadsChange]);
  const threadSelection = useWithoutBotSelection({
    selection: props.selection,
    onSelectionChange: props.onSelectionChange,
    threads,
    visible,
    now,
    actions: rows.actions,
    closeOpenSwipe: rows.closeOpenSwipe,
  });
  useJumpShortcuts(
    items.filter((item) => item.type === "thread" || item.type === "pending"),
    (target) => {
      if (target.type === "pending") {
        rows.actions.openPendingTask(target.task);
        return;
      }
      const { thread, match } = target;
      if (match?.messageId) {
        requestThreadMessageJump(scopedThreadKey(thread.environmentId, thread.id), match.messageId);
      }
      rows.actions.openThread(thread);
    },
    visible,
  );

  const { bindContainer, maintainVisibleContentPosition } = useListScrollAnchor(
    items,
    visible && !searching && !threadSelection.selectionMode,
    scopeKey,
    projectFilter.selectedKey,
    () => {
      const state = listRef.current?.getState();
      // At rest a row that comes on top must show, so only a scrolled list is held in place.
      return state && { isAtStart: state.scroll <= searchHeight + 1, scroll: state.scroll };
    },
  );
  const [noticeClearance, setNoticeClearance] = useState(0);
  const workspace = useWorkspaceTabControls();
  const paddingBottom = Math.max(noticeClearance, workspace?.bottomClearance ?? 0, FOOT);

  const openChat = useOpenBotChat();
  const openBot = useStableCallback(({ environmentId, bot }: DirectoryBot) =>
    openChat({ environmentId: String(environmentId), botId: String(bot.id) }),
  );
  const [menu, setMenu] = useState<{ readonly entry: DirectoryBot; readonly open: boolean } | null>(
    null,
  );
  const openMenu = useStableCallback((entry: DirectoryBot) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setMenu({ entry, open: true });
  });
  // The sheet keeps what it opened with: the problem may end while it is read.
  const [warning, setWarning] = useState<{
    readonly value: HostPressureWarning;
    readonly open: boolean;
  } | null>(null);

  const renderListItem = (item: BotsListItem) => {
    switch (item.type) {
      case "bot":
        return (
          <DiscussionRow
            entry={item.bot}
            place={space.placeOfBot(item.bot)}
            visible={visible && viewableKeys.has(item.key)}
            now={now}
            onOpen={openBot}
            onMenu={openMenu}
          />
        );
      case "group":
        return (
          <DiscussionsSection
            title={item.name}
            count={item.count}
            collapsed={item.collapsed}
            onPress={() => toggle(item.key.slice("group:".length))}
          />
        );
      case "threads-header": {
        const title = item.searching
          ? gt({ context: "heading above the threads a search found, a bot's included" })`Threads`
          : gt`Threads without a bot`;
        return (
          <DiscussionsSection
            // The filter is out of sight with the search, so the title says it is on.
            title={projectFilter.title === null ? title : `${title} · ${projectFilter.title}`}
            count={item.count}
            collapsed={item.collapsed}
            beside={titled}
            {...(item.searching ? {} : { onPress: () => toggle(WITHOUT_BOT_COLLAPSE_KEY) })}
          />
        );
      }
      case "thread":
        return (
          <WithoutBotThreadRow
            thread={item.thread}
            now={now}
            showEnvironment={false}
            place={space.placeOfThread(item.thread)}
            selected={false}
            bot={item.bot}
            match={item.match}
            searchQuery={search?.query ?? ""}
            row={DiscussionThreadRow}
          />
        );
      case "pending":
        return (
          <WithoutBotPendingRow
            task={item.task}
            now={now}
            bot={
              directoryBots(directory).find(
                ({ bot, environmentId }) =>
                  bot.id === botIdOfTask(item.task) && environmentId === item.task.environmentId,
              ) ?? null
            }
            row={DiscussionThreadRow}
          />
        );
      case "show-more":
        return (
          <DiscussionsMoreRow
            hiddenCount={item.hiddenCount}
            state={item.state}
            onPress={showMore}
          />
        );
      case "no-threads":
        return (
          <DiscussionsNote
            title={gt`No threads in ${{ name: item.project }}`}
            detail={gt`Choose another project or create a new task.`}
          />
        );
      case "no-results": {
        const query = item.query;
        return item.status === "searching" ? (
          <DiscussionsNote
            title={gt`Searching thread messages…`}
            detail={gt`Looking for "${{ query }}" in messages.`}
          />
        ) : item.status === "failed" ? (
          <DiscussionsNote
            title={gt`Search failed`}
            detail={gt`Couldn't search messages for "${{ query }}". Change the search to try again.`}
          />
        ) : (
          <DiscussionsNote title={gt`No results for “${{ query }}”`} />
        );
      }
      case "loading":
        return (
          <View className="items-center py-10">
            <AppActivityIndicator colorClassName="accent-nd-muted" />
          </View>
        );
      case "silent":
        return <DiscussionsNote title={gt`No bots to show for now.`} />;
      case "empty":
        return (
          <DiscussionsNote
            title={
              space.view.open === null
                ? gt`No bots yet.`
                : gt`No bot in ${{ space: space.view.open.name }} yet.`
            }
            detail={gt`Create one here or on the desktop.`}
            action={{
              label: gt`New bot`,
              onPress: () =>
                navigation.navigate(
                  "NewBotPage",
                  selection === null ? undefined : { environmentId: selection[0]! },
                ),
            }}
          />
        );
    }
  };
  const renderItem = ({ item }: { readonly item: DiscussionItem }) => {
    if (item.type === "new-design") return <NewDesignNote />;
    if (item.type === "space") {
      return <DiscussionsSpace space={item.space} name={space.nameOf(item.space)} />;
    }
    if (item.type === "away") return <AwayMachinesRow machines={item.machines} />;
    if (item.type !== "pressure") return renderListItem(item);
    return pressure === null ? null : (
      <MachinePressureRow
        warning={pressure}
        onPress={() => setWarning({ value: pressure, open: true })}
      />
    );
  };

  return (
    <View className="flex-1 bg-nd-canvas">
      <View
        ref={bindContainer}
        className="flex-1"
        onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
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
                    visible,
                    now,
                    shells,
                    spaces: space.view,
                    section,
                    search,
                    pressure,
                    threadSelection: threadSelection.rows,
                  }}
                  maintainVisibleContentPosition={maintainVisibleContentPosition}
                  onViewableItemsChanged={(info) =>
                    setViewableKeys(
                      new Set(
                        info.viewableItems
                          .filter((token) => token.isViewable)
                          .map((token) => token.key),
                      ),
                    )
                  }
                  onLoad={settleLaunchSplashHomeRows}
                  estimatedItemSize={78}
                  drawDistance={1_000}
                  getItemType={(item) => item.type}
                  recycleItems
                  renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
                  ListHeaderComponent={
                    <SearchRow
                      height={searchHeight}
                      label={props.search.label}
                      placeholder={props.search.placeholder}
                      hidden={props.search.open}
                      items={props.search.items}
                      onPress={props.search.onOpen}
                    />
                  }
                  initialScrollOffset={initialOffset}
                  // The search shows whole or not at all; past it the list scrolls freely.
                  snapToOffsets={[0, searchHeight]}
                  snapToEnd={false}
                  style={{ flex: 1 }}
                  contentInsetAdjustmentBehavior="never"
                  showsVerticalScrollIndicator={false}
                  keyboardDismissMode="on-drag"
                  keyboardShouldPersistTaps="handled"
                  {...rows.scrollGateHandlers}
                  scrollEventThrottle={16}
                  // Tall enough to hide the search even when the rows do not fill the screen.
                  contentContainerStyle={{ paddingBottom, minHeight: height + searchHeight }}
                />
              </GestureDetector>
            </SwipeableScrollGateProvider>
          </ThreadRowSelectionContext>
        </ThreadRowActionsContext>
      </View>
      <ThreadUndoNotice
        visible={visible}
        showLoadPill={false}
        onOpenThread={props.onOpenThread}
        onClearanceChange={setNoticeClearance}
        selectionBar={threadSelection.selectionBar}
      />
      <SpaceNoticeSlot visible={visible} />
      {menu === null ? null : (
        <BotActionsSheet
          key={`${menu.entry.environmentId}:${menu.entry.bot.id}`}
          entry={menu.entry}
          open={menu.open}
          onClose={() => setMenu({ ...menu, open: false })}
        />
      )}
      {warning === null ? null : (
        <MachinePressureSheet
          warning={pressure ?? warning.value}
          open={warning.open}
          onClose={() => setWarning({ ...warning, open: false })}
          onOpenThread={props.onOpenThread}
        />
      )}
    </View>
  );
}
