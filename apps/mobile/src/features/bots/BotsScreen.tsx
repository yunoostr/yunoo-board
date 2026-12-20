import { useAtomValue } from "@effect/atom-react";
import type { BotId, EnvironmentId } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react-native";
import { useState } from "react";
import { LegendList } from "@legendapp/list/react-native";
import { Platform, View } from "react-native";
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
import { useAndroidFloatingTabs } from "../settings/appearance/AppearancePreferencesProvider";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { BotGroupHeader, BotRow, FeaturedBotCard } from "./BotRows";
import { EnvironmentScopeBar } from "./EnvironmentScopeBar";
import { buildBotsListItems, type BotsListItem, latestBotThread } from "./bots-list.logic";
import { useCollapsedBotGroups } from "./useCollapsedBotGroups";

const ANDROID_LIST_TOP_SPACER_HEIGHT = 16;

/** The Bots tab: the first bot large, then every bot as a contact, in the desktop's groups and order. */
export function BotsScreen(props: {
  /** False while a chat or another tab covers the list, so no face keeps animating under it. */
  readonly visible: boolean;
  readonly onOpenThread: (params: { environmentId: string; threadId: string }) => void;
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

  const items = buildBotsListItems(directory, collapsed);
  const labels = new Map(directory.blocks.map((block) => [block.environmentId, block.label]));
  const bottomPadding =
    Platform.OS === "ios"
      ? Math.max(insets.bottom, 24, workspace?.bottomClearance ?? 0)
      : floatingTabsEnabled && workspace
        ? workspace.bottomClearance
        : Math.max(insets.bottom, 16);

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
          <LegendList
            data={items}
            keyExtractor={(item) => item.key}
            renderItem={renderItem}
            extraData={{
              viewableKeys,
              visible: props.visible,
              nowMs,
              showEnvironment: directory.showEnvironment,
              shells,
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
            contentContainerStyle={{ paddingBottom: bottomPadding }}
          />
        </View>
      </ScreenContent>
    </View>
  );
}
