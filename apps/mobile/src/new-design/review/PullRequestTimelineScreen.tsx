import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { parsePullRequestAnchor } from "@yunoo/shared/pullRequestAnchor";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { PullRequestActivityFilters } from "../../features/pull-requests/PullRequestActivityFilters";
import { PullRequestMarkdownRepository } from "../../features/pull-requests/PullRequestMarkdown";
import { PullRequestReadStatus } from "../../features/pull-requests/PullRequestPresentation";
import { usePullRequestActivityFilter } from "../../features/pull-requests/usePullRequestActivityFilter";
import { usePullRequestActivityRows } from "../../features/pull-requests/usePullRequestActivityRows";
import {
  pullRequestTarget,
  type PullRequestParams,
} from "../../features/pull-requests/usePullRequestDiff";
import { usePullRequestPermissions } from "../../features/pull-requests/usePullRequestPermissions";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { composerPullRequests } from "../../state/pull-requests";
import { useEnvironmentQuery } from "../../state/query";
import { usePullToRefresh } from "../../state/use-pull-to-refresh";
import { ND } from "../metrics";

/** Everything that happened on a pull request, with the tablet's filters. */
export function PullRequestTimelineScreen({ route }: StaticScreenProps<PullRequestParams>) {
  const params = route.params;
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const target = pullRequestTarget(params);
  const detail = useEnvironmentQuery(composerPullRequests.detail(target));
  const permissions = usePullRequestPermissions(params, detail.data);
  const pull = usePullToRefresh(composerPullRequests.activity(target));
  const { filter, setFilter } = usePullRequestActivityFilter(
    parsePullRequestAnchor(params.navigationUrl)?.kind,
  );
  const content = usePullRequestActivityRows(params, filter);
  const list = useRef<LegendListRef>(null);
  const linkedIndex = content.rows.findIndex((row) => row.key === content.targetKey);
  const followed = useRef(false);
  // Rows above the linked one measure in after the first jump, so it is held until the user scrolls.
  const held = useRef<number | null>(null);
  const showRow = (index: number) =>
    void list.current?.scrollToIndex({ index, viewPosition: 0, viewOffset: 12, animated: false });
  const followLink = useEffectEvent(() => {
    if (followed.current) return;
    if (content.targetThread) {
      followed.current = true;
      navigation.navigate("PullRequestDiscussion", {
        ...params,
        discussionId: content.targetThread.id,
      });
    } else if (linkedIndex >= 0) {
      followed.current = true;
      held.current = linkedIndex;
      showRow(linkedIndex);
    }
  });
  const targetThreadId = content.targetThread?.id;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- reveals the linked activity once its asynchronous rows arrive
  useEffect(() => {
    followLink();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the linked row or thread arrives after the first render
  }, [linkedIndex, targetThreadId]);
  return (
    <PullRequestMarkdownRepository params={params} changeRequest={detail.data}>
      <View className="flex-1 bg-screen">
        <AppBar
          title={gt`Timeline`}
          onBack={() => navigation.goBack()}
          actions={
            permissions.canComment
              ? [
                  {
                    accessibilityLabel: gt`Add comment`,
                    icon: "plus.bubble",
                    onPress: () =>
                      navigation.navigate("PullRequestReview", { ...params, mode: "comment" }),
                  },
                ]
              : undefined
          }
        />
        <ScreenContent>
          <AnimatedLegendList
            ref={list}
            className="flex-1"
            renderScrollComponent={NativeScrollView}
            contentInsetAdjustmentBehavior="automatic"
            refreshControl={
              <RefreshControl
                refreshing={pull.refreshing}
                onRefresh={() => void pull.onRefresh()}
              />
            }
            data={content.rows}
            keyExtractor={(row) => row.key}
            renderItem={({ item }) => <>{item.content}</>}
            recycleItems={false}
            estimatedItemSize={220}
            maintainVisibleContentPosition={false}
            onScrollBeginDrag={() => {
              held.current = null;
            }}
            onItemSizeChanged={() => {
              if (held.current === null) return;
              // A filter or refresh that moved the row ends the hold.
              if (held.current !== linkedIndex) held.current = null;
              else showRow(held.current);
            }}
            contentContainerStyle={{
              paddingHorizontal: ND.gutter,
              paddingTop: 4,
              paddingBottom: insets.bottom + 24,
            }}
            ListHeaderComponent={
              <>
                <PullRequestActivityFilters
                  value={filter}
                  onChange={setFilter}
                  hiddenCount={content.hiddenCount}
                />
                <PullRequestReadStatus
                  pending={content.pending}
                  error={content.error}
                  terminology={sourceControlClients.get(detail.data?.provider).changeRequest}
                />
              </>
            }
          />
        </ScreenContent>
      </View>
    </PullRequestMarkdownRepository>
  );
}
