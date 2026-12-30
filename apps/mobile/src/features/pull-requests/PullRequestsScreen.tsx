import { usePaneRole } from "../../components/ui/Pane";
import { Button } from "../../components/ui/Button";
import {
  applyPullRequestFilterChange,
  parsePullRequestQuery,
  pullRequestMenuFilters,
} from "@yunoo/client-runtime/pull-request-query";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { use, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { useAtomValue } from "@effect/atom-react";
import { Keyboard, Platform, Pressable, View } from "react-native";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { SymbolView } from "../../components/ui/AppSymbol";
import { EmptyState } from "../../components/ui/EmptyState";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { useSpaceView } from "../../state/spaces";
import { useWorkspaceState } from "../../state/workspace";
import { useProjects } from "../../state/entities";
import { environmentPresentations } from "../../state/presentation";
import { PullRequestListRow } from "./PullRequestListRow";
import {
  PullRequestListFilters,
  usePullRequestListFilters,
  type PullRequestFilterMenu,
} from "./PullRequestListFilters";
import type { MenuProps } from "../../components/ui/Menu.types";
import type { PagedListView } from "../layout/workspace/paged-list-view";
import { SavedViewsMenu, type SavedViewsMenuProps } from "../layout/workspace/SavedViewsMenu";
import { pullRequestViewMatches, type PullRequestSavedViewScope } from "./pullRequestSavedViews";
import { usePullRequestList } from "./usePullRequestList";
import { usePullRequestListControls } from "./usePullRequestListControls";
import { usePullRequestListActions } from "./usePullRequestListActions";
import {
  distinctIgnoringCase,
  filterPullRequestList,
  pullRequestListCoveredRepositories,
  pullRequestListFacets,
  pullRequestListInput,
  pullRequestListRowsAreEqual,
  scopedPullRequestListKey as pullRequestKey,
  type EnvironmentPullRequestListEntry,
  withoutScratchProjectScope,
  pullRequestProjectChoices,
} from "./pullRequestList";
import {
  entriesInSpace,
  machinesInSpace,
  projectsInSpace,
  pullRequestControlsInSpace,
  pullRequestInputInSpace,
} from "../../new-design/spaces/space-content.logic";
import { useSpaceProjects } from "../../new-design/spaces/space-projects";
import { useDebouncedValue } from "../../state/queries";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { useSearchScrollRestoration } from "../layout/workspace/useSearchScrollRestoration";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";

function PullRequestListError(props: { readonly message: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.message}
      accessibilityState={{ expanded }}
      onPress={() => setExpanded((value) => !value)}
      // A long press selects the text; collapsing under that selection crashes Android's
      // smart-select animation, so it must not also count as a press.
      onLongPress={() => undefined}
      className="min-h-11 flex-row items-center gap-3 px-4 py-2.5 active:opacity-70"
    >
      <SymbolView
        name="exclamationmark.triangle"
        size={18}
        tintColorClassName="accent-icon-muted"
      />
      <Text
        selectable={expanded}
        numberOfLines={expanded ? undefined : 1}
        ellipsizeMode="tail"
        className="min-w-0 flex-1 text-sm text-foreground-muted"
      >
        {props.message}
      </Text>
      <SymbolView
        name={expanded ? "chevron.up" : "chevron.down"}
        size={11}
        tintColorClassName="accent-icon-muted"
      />
    </Pressable>
  );
}

/** What a page needs to draw this list its own way. */
export interface PullRequestListView extends PagedListView {
  readonly entries: ReadonlyArray<EnvironmentPullRequestListEntry>;
  /** The signed-in login by `"<environment> <host>"`. */
  readonly viewers: Readonly<Record<string, string>>;
  /** What could not be read. */
  readonly notices: ReadonlyArray<{ readonly key: string; readonly message: string }>;
  readonly filters: PullRequestFilterMenu | null;
  readonly savedViews: SavedViewsMenuProps<PullRequestSavedViewScope>;
  readonly actions: (item: EnvironmentPullRequestListEntry) => MenuProps["actions"];
  readonly onAction: (item: EnvironmentPullRequestListEntry, action: string) => void;
  readonly busyKey: string | null;
  readonly onSelect: (item: EnvironmentPullRequestListEntry) => void;
}

export function PullRequestsScreen(
  props: {
    readonly sidebar?: boolean;
    readonly selectedPullRequestKey?: string | null;
    /**
     * Places the list under a header that opens the full filter menu (the Android toolbar). The
     * filters live here, so the header gets them in the same render as the list.
     */
    readonly renderFrame?: (filters: PullRequestFilterMenu | null, list: ReactNode) => ReactNode;
    /** Draws the whole page from what this list holds; its filters and paging stay here. */
    readonly Page?: ComponentType<{ readonly view: PullRequestListView }>;
  } = {},
) {
  const { Page } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const primaryColumn = use(NativePrimaryColumnContext);
  const workspace = useWorkspaceTabControls()!;
  const tab = useWorkspaceTabsSelector((state) => state.tabs.pullRequests)!;
  const space = useSpaceProjects();
  const { open: openSpace } = useSpaceView();
  const environments = machinesInSpace(useWorkspaceState().environments, space);
  // Without providers, so a provider status check does not re-render the list.
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  // UIKit insets the list by its column's safe area, which this context can report as 0.
  const columnSafeBottom = useNativeColumnLayoutMetrics()?.safeArea.bottom;
  const bottomSafeArea =
    Platform.OS === "ios" ? (columnSafeBottom ?? insets.bottom) : insets.bottom;
  const listRef = useRef<LegendListRef>(null);
  const [initialScrollOffset] = useState(() => workspace.getScrollOffset("pullRequests"));
  useSearchScrollRestoration(tab.searchMode, () => {
    void listRef.current?.scrollToOffset({
      offset: tab.scrollOffset - contentTopInset,
      animated: false,
    });
  });
  const maintainVisiblePosition = {
    data: tab.searchMode === "resting",
    shouldRestorePosition: () => workspace.getScrollOffset("pullRequests") > 0,
  };
  const debouncedQuery = useDebouncedValue(tab.query.trim(), 180);
  const query = tab.searchMode === "resting" ? "" : debouncedQuery;
  const typedQuery = tab.searchMode === "resting" ? "" : tab.query;
  const listControls = usePullRequestListControls();
  const selectedEnvironmentId = listControls.environmentId;
  const environmentId = environments.some((item) => item.environmentId === selectedEnvironmentId)
    ? selectedEnvironmentId
    : null;
  const selectDetail = useSelectWorkspaceDetail();
  const selectPullRequest = (item: EnvironmentPullRequestListEntry) => {
    Keyboard.dismiss();
    const params = {
      environmentId: String(item.environmentId),
      projectId: String(item.projectId),
      repository: item.repository,
      number: item.number,
      host: item.host,
      initialSummary: item,
    };
    selectDetail({ name: "PullRequest", params });
  };
  const allProjects = projectsInSpace(useProjects(), space);
  const savedControls = listControls.controlsFor(environmentId);
  const controls = useMemo(
    () => pullRequestControlsInSpace(withoutScratchProjectScope(savedControls, allProjects), space),
    [allProjects, savedControls, space],
  );
  const targets = useMemo(
    () =>
      environments
        .filter(
          (environment) =>
            configs.get(environment.environmentId) !== undefined &&
            (environmentId === null || environment.environmentId === environmentId) &&
            (!controls.projectEnvironmentId ||
              environment.environmentId === controls.projectEnvironmentId),
        )
        .sort((left, right) => left.environmentId.localeCompare(right.environmentId))
        .map((environment) => ({
          environmentId: environment.environmentId,
          input: pullRequestInputInSpace(
            pullRequestListInput(controls, query),
            environment.environmentId,
            space,
          ),
        })),
    [environments, environmentId, configs, controls, query, space],
  );
  // The page drawn elsewhere shows no line counts, so none are asked for.
  const result = usePullRequestList(targets, { stats: Page === undefined });
  const connectedTargets = targets.filter((target) =>
    environments.some(
      (environment) =>
        environment.environmentId === target.environmentId &&
        environment.connectionState === "connected",
    ),
  );
  const { actions, select, busyKey } = usePullRequestListActions(
    connectedTargets.map((target) => target.environmentId),
    result.updateEntry,
  );
  const paneRole = usePaneRole();
  const sidebar = props.sidebar === true || (primaryColumn !== null && paneRole === "sidebar");
  const selectedKey = props.selectedPullRequestKey ?? primaryColumn?.selectedPullRequestKey;
  const connectedKey = connectedTargets.map((target) => target.environmentId).join("\n");
  const connectedEnvironmentIds = useMemo(
    () => new Set(connectedKey ? connectedKey.split("\n") : []),
    [connectedKey],
  );
  const coveredRepositories = useMemo(
    () =>
      pullRequestListCoveredRepositories(
        result.answeredHeads,
        allProjects,
        connectedEnvironmentIds,
      ),
    [result.answeredHeads, allProjects, connectedEnvironmentIds],
  );
  const entries = useMemo(
    () =>
      filterPullRequestList(
        entriesInSpace(result.entries, space),
        controls,
        result.data?.viewers ?? {},
        query,
        result.data.localSearchHosts,
        connectedEnvironmentIds,
        coveredRepositories,
      ),
    [
      result.entries,
      space,
      controls,
      query,
      result.data,
      connectedEnvironmentIds,
      coveredRepositories,
    ],
  );
  const facets = pullRequestListFacets(result.entries);
  const [knownFacets, setKnownFacets] = useState({ environmentId, source: facets, ...facets });
  if (knownFacets.environmentId !== environmentId || knownFacets.source !== facets) {
    setKnownFacets((previous) => ({
      source: facets,
      environmentId,
      authors: distinctIgnoringCase([
        ...(previous.environmentId === environmentId ? previous.authors : []),
        ...facets.authors,
      ]).sort(),
      labels: distinctIgnoringCase([
        ...(previous.environmentId === environmentId ? previous.labels : []),
        ...facets.labels,
      ]).sort(),
      labelColors: {
        ...facets.labelColors,
        ...(previous.environmentId === environmentId ? previous.labelColors : {}),
      },
    }));
  }
  const labelColors =
    knownFacets.environmentId === environmentId ? knownFacets.labelColors : facets.labelColors;
  const projects = pullRequestProjectChoices(allProjects, {
    environmentId,
    controls,
    environmentLabels: new Map(
      environments.map((item) => [item.environmentId, item.environmentLabel]),
    ),
    servesPullRequests: (id) => configs.get(id)?.environment.capabilities.pullRequests === true,
  });
  const filters = usePullRequestListFilters({
    fullMenu: Page !== undefined,
    environments: environments.map((item) => ({
      id: String(item.environmentId),
      label: item.environmentLabel,
    })),
    environmentId,
    onEnvironmentChange: listControls.setEnvironmentId,
    value: {
      ...controls,
      filters: pullRequestMenuFilters(parsePullRequestQuery(typedQuery).filters, controls.filters),
    },
    onChange: (next) => {
      const update = applyPullRequestFilterChange(typedQuery, controls.filters, next.filters);
      listControls.setControls(environmentId, { ...next, filters: update.filters });
      if (update.query !== typedQuery)
        workspace.dispatch({ type: "query", tab: "pullRequests", query: update.query });
      void listRef.current?.scrollToOffset({
        offset: -contentTopInset,
        animated: false,
      });
    },
    authors: knownFacets.environmentId === environmentId ? knownFacets.authors : facets.authors,
    labels: knownFacets.environmentId === environmentId ? knownFacets.labels : facets.labels,
    labelColors,
    projects,
    onSearch: (kind) =>
      navigation.navigate("PullRequestFilterSearch", {
        kind,
        environmentId,
        environmentIds: targets.map((target) => String(target.environmentId)),
        suggestions: knownFacets.environmentId === environmentId ? knownFacets[kind] : facets[kind],
        labelColors,
      }),
  });
  const renderPullRequest = ({ item }: { readonly item: EnvironmentPullRequestListEntry }) => (
    <PullRequestListRow
      item={item}
      onSelect={selectPullRequest}
      getActions={actions}
      onAction={select}
      busy={busyKey === pullRequestKey(item)}
      selected={selectedKey === pullRequestKey(item)}
      sidebar={sidebar}
    />
  );
  const savedViews: SavedViewsMenuProps<PullRequestSavedViewScope> = {
    read: (preferences) => preferences.pullRequestSavedViews,
    write: (pullRequestSavedViews) => ({ pullRequestSavedViews }),
    list: "pullRequest",
    suggestedName: controls.involvement === "reviewing" ? gt`PRs Requesting My Review` : "",
    matches: pullRequestViewMatches,
    scope: {
      environmentId,
      controls,
      query: tab.searchMode === "resting" ? "" : tab.query,
    },
    onApply: async (view) => {
      await listControls.applyView(view);
      workspace.dispatch(
        view.query.trim()
          ? { type: "search", tab: "pullRequests" }
          : { type: "cancel", tab: "pullRequests", scrollToTop: true },
      );
      workspace.dispatch({
        type: "query",
        tab: "pullRequests",
        query: view.query.trim(),
      });
      void listRef.current?.scrollToOffset({
        offset: Platform.OS === "ios" ? -insets.top : 0,
        animated: false,
      });
    },
  };
  const notices = (result.data?.errors ?? []).map((error) => ({
    key: `${error.environmentId} ${error.projectTitle} ${error.message}`,
    message: `${error.projectTitle || environments.find((environment) => environment.environmentId === error.environmentId)?.environmentLabel || gt({ context: "fallback name for a server" })`Environment`}: ${error.message}`,
  }));
  const empty = {
    title: result.error
      ? gt`Couldn't load pull requests`
      : targets.length && connectedTargets.length === 0
        ? gt`Environment offline`
        : targets.length
          ? query
            ? gt`No results`
            : gt`No matching pull requests`
          : gt`Connect an environment`,
    detail:
      result.error ??
      (targets.length && connectedTargets.length === 0
        ? gt`Reconnect to load pull requests that aren't saved on this device.`
        : targets.length
          ? openSpace === null
            ? gt`Pull requests from the selected environments' projects appear here.`
            : gt`Only what belongs to ${{ space: openSpace.name }} shows here.`
          : gt`Add an environment in Settings to browse its pull requests.`),
  };
  const recordScroll = (offset: number) =>
    workspace.recordScrollOffset("pullRequests", Math.max(0, offset + contentTopInset));
  if (Page)
    return (
      <Page
        view={{
          listRef,
          entries,
          viewers: result.data?.viewers ?? {},
          notices,
          filters: filters.headerMenu,
          savedViews,
          actions,
          onAction: select,
          busyKey,
          onSelect: selectPullRequest,
          loading: result.isPending && connectedTargets.length > 0,
          refreshing: result.refreshing,
          onRefresh: result.onRefresh,
          loadMore: result.loadMore,
          loadingMore: result.loadingMore,
          loadMoreError: result.loadMoreError,
          hasMore: result.hasMore,
          empty,
          contentTopInset,
          initialScrollOffset,
          recordScroll,
          bottom: Math.max(bottomSafeArea, workspace.bottomClearance),
        }}
      />
    );

  const list = (
    <View className={sidebar ? "flex-1 bg-drawer" : "flex-1 bg-screen"}>
      <LegendList
        ref={listRef}
        data={entries}
        extraData={`${selectedKey}:${busyKey}`}
        keyExtractor={pullRequestKey}
        itemsAreEqual={pullRequestListRowsAreEqual}
        estimatedItemSize={88}
        drawDistance={1_000}
        maintainVisibleContentPosition={result.continued ? maintainVisiblePosition : false}
        onEndReached={() => void result.loadMore()}
        onEndReachedThreshold={0.5}
        onViewableItemsChanged={result.onViewableItemsChanged}
        refreshControl={
          <RefreshControl
            refreshing={result.refreshing}
            onRefresh={() => void result.onRefresh()}
            // The list already accounts for the navigation header in its content inset.
            progressViewOffset={Platform.OS === "ios" ? 60 : undefined}
          />
        }
        alwaysBounceVertical
        // Android flashes a list's scrollbar whenever it becomes visible, which was every return
        // to this tab. The thread list shows none either.
        showsVerticalScrollIndicator={Platform.OS !== "android"}
        recycleItems
        renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
        contentInsetAdjustmentBehavior="never"
        contentInset={Platform.OS === "ios" ? { top: contentTopInset } : undefined}
        // A plain offset: LegendList adds the list header to an index-based restore, which
        // landed every return one header lower.
        initialScrollOffset={
          initialScrollOffset > 0 ? initialScrollOffset - contentTopInset : undefined
        }
        contentContainerStyle={{
          paddingBottom: Math.max(bottomSafeArea, workspace.bottomClearance),
        }}
        onScroll={(event) => recordScroll(event.nativeEvent.contentOffset.y)}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        renderItem={renderPullRequest}
        // Lifted above the rows so an iOS filter menu's dismissal morph is not covered.
        ListHeaderComponentStyle={{ zIndex: 1 }}
        ListHeaderComponent={
          <>
            <PullRequestListFilters
              sidebar={sidebar}
              savedViewsMenu={<SavedViewsMenu {...savedViews} />}
              filters={filters}
            />
            {notices.length ? (
              <View key={JSON.stringify(targets)}>
                {notices.map((notice) => (
                  <PullRequestListError key={notice.key} message={notice.message} />
                ))}
              </View>
            ) : null}
          </>
        }
        ListFooterComponent={
          result.loadingMore ? (
            <View className="items-center py-5">
              <AppActivityIndicator
                colorClassName="accent-icon"
                accessibilityLabel={gt`Loading more pull requests`}
              />
            </View>
          ) : result.loadMoreError ? (
            <View className="items-center gap-2 px-8 py-4">
              <Text className="text-xs text-foreground-muted">{result.loadMoreError}</Text>
              <Button
                label={gt`Try again`}
                accessibilityLabel={gt`Retry loading more pull requests`}
                onPress={() => void result.loadMore(true)}
              />
            </View>
          ) : result.hasMore ? (
            // A filtered page can be too short to scroll, which leaves nothing to reach the end of.
            <View className="items-center py-4">
              <Button
                label={gt`Load more`}
                accessibilityLabel={gt`Load more pull requests`}
                onPress={() => void result.loadMore()}
              />
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          result.isPending && connectedTargets.length > 0 ? (
            <View className="items-center py-12">
              <AppActivityIndicator colorClassName="accent-icon" />
            </View>
          ) : (
            <View className="px-8 py-12">
              <EmptyState title={empty.title} detail={empty.detail} variant="plain" />
            </View>
          )
        }
      />
    </View>
  );
  return props.renderFrame ? props.renderFrame(filters.headerMenu, list) : list;
}
