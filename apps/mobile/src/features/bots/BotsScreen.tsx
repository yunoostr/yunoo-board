import { useAtomValue } from "@effect/atom-react";
import type { BotId, EnvironmentId } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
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
import { useBotDirectory } from "../../state/bot-directory";
import { useEnvironmentScope } from "../../state/environment-scope";
import { environmentThreadShells } from "../../state/threads";
import { ThreadUndoNotice } from "../home/ThreadUndoNotice";
import { SwipeableScrollGateProvider } from "../home/thread-swipe-actions";
import { useAndroidFloatingTabs } from "../settings/appearance/AppearancePreferencesProvider";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { BotGroupHeader, BotRow, FeaturedBotCard } from "./BotRows";
import { EnvironmentScopeBar } from "./EnvironmentScopeBar";
import {
  buildBotsListItems,
  type BotsListItem,
  latestBotThread,
  WITHOUT_BOT_COLLAPSE_KEY,
} from "./bots-list.logic";
import { useCollapsedBotGroups } from "./useCollapsedBotGroups";
import {
  useWithoutBotRows,
  useWithoutBotSection,
  WithoutBotRowActionsContext,
} from "./useWithoutBotRows";
import { WithoutBotHeader, WithoutBotPendingRow, WithoutBotThreadRow } from "./WithoutBotRows";

const ANDROID_LIST_TOP_SPACER_HEIGHT = 16;

/** The Bots tab: the first bot large, then every bot as a contact, in the desktop's groups and order. */
export function BotsScreen(props: {
  /** False while a chat or another tab covers the list, so no face keeps animating under it. */
  readonly visible: boolean;
  /** What the header's search field holds; blank shows the whole list. */
  readonly searchQuery: string;
  readonly onOpenThread: (params: ReactNavigation.RootParamList["Thread"]) => void;
}) {
  const gt = useGT();
  const { environmentId: selection } = useEnvironmentScope();
  const directory = useBotDirectory(selection);
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const { collapsed, toggle } = useCollapsedBotGroups();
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
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const listRef = useRef<LegendListRef>(null);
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
  const section = useWithoutBotSection(selection, collapsed.has(WITHOUT_BOT_COLLAPSE_KEY));

  const items = buildBotsListItems(directory, collapsed, section, props.searchQuery);
  const labels = new Map(directory.blocks.map((block) => [block.environmentId, block.label]));
  const bottomPadding = Math.max(
    noticeClearance,
    Platform.OS === "ios"
      ? Math.max(insets.bottom, 24, workspace?.bottomClearance ?? 0)
      : floatingTabsEnabled && workspace
        ? workspace.bottomClearance
        : Math.max(insets.bottom, 16),
  );

  const opener = (environmentId: EnvironmentId, botId: BotId) => {
    const thread = latestBotThread(shells, environmentId, botId);
    return thread === null
      ? null
      : () =>
          props.onOpenThread({ environmentId: String(environmentId), threadId: String(thread.id) });
  };

  const renderItem = ({ item }: { readonly item: BotsListItem }) => {
    switch (item.type) {
      case "featured":
        return (
          <FeaturedBotCard
            entry={item.bot}
            visible={props.visible && viewableKeys.has(item.key)}
            now={nowMs}
            onPress={opener(item.bot.environmentId, item.bot.bot.id)}
          />
        );
      case "bot":
        return (
          <BotRow
            entry={item.bot}
            showEnvironment={directory.showEnvironment}
            visible={props.visible && viewableKeys.has(item.key)}
            now={nowMs}
            onPress={opener(item.bot.environmentId, item.bot.bot.id)}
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
          />
        );
      case "pending":
        return <WithoutBotPendingRow task={item.task} now={nowMs} />;
      case "no-results": {
        const query = item.query;
        return (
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
      case "silent": {
        const machine = item.machines[0] ?? "";
        const machines = item.machines.join(", ");
        return (
          <AppText className="px-8 py-8 text-center text-base text-foreground-muted">
            {gt`${plural(
              { count: item.machines.length },
              {
                one: part`No bots to show: ${{ machine }} is not answering.`,
                other: part`No bots to show: ${{ machines }} are not answering.`,
              },
            )}`}
          </AppText>
        );
      }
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
        <View className={cn("flex-1", Platform.OS !== "android" && "bg-screen")}>
          <WithoutBotRowActionsContext value={rows.actions}>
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
                  }}
                  onViewableItemsChanged={onViewableItemsChanged}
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
          </WithoutBotRowActionsContext>
        </View>
      </ScreenContent>
      <ThreadUndoNotice
        visible={props.visible}
        onOpenThread={props.onOpenThread}
        onClearanceChange={setNoticeClearance}
      />
    </View>
  );
}
