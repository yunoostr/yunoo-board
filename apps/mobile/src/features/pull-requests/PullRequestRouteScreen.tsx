import {
  isFileDiffCollapsed,
  withFileDiffFold,
  type FileDiffFoldChoices,
} from "@yunoo/client-runtime/pull-request-diff-fold";
import {
  parsePullRequestAnchor,
  pullRequestDiffPathMatches,
  pullRequestLinkCommit,
  resolvePullRequestAnchorRange,
} from "@yunoo/shared/pullRequestAnchor";
import { T, useGT, useMessages, Var, plural, part, select } from "gt-react-native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { Chip } from "../../components/ui/Chip";
import { pullRequestTabOffset } from "./pullRequestTabScroll";
import { guideFocusedRows, type GuideDiffFocus } from "@yunoo/client-runtime/review-guide-tour";
import { PullRequestGuideContent } from "./guide/PullRequestGuideScreen";
import { useReviewGuidesEnabled } from "./guide/useReviewGuide";
import { PullRequestActivityFilters } from "./PullRequestActivityFilters";
import { usePullRequestActivityFilter } from "./usePullRequestActivityFilter";
import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import Animated from "react-native-reanimated";
import {
  PR_ROW_LAYOUT,
  PR_ROW_ENTER,
  PR_ROW_EXIT,
  PR_POSITION_LAYOUT,
} from "./pullRequestAnimations";
import * as Clipboard from "expo-clipboard";
import { Button } from "../../components/ui/Button";
import { usePullRequestReviewDraft } from "./usePullRequestReviewDraft";
import { usePullRequestFilesViewed } from "./usePullRequestFilesViewed";
import { usePullRequestPermissions } from "./usePullRequestPermissions";
import { usePullRequestDescription } from "./usePullRequestDescription";
import { annotatePullRequestDiff, reviewPosition } from "./pullRequestDiffComments";
import { usePullRequestFileFilter } from "./usePullRequestFileFilter";
import { onlyPullRequestFile } from "./pullRequestFileFilters";
import {
  handlePullRequestDiffDebugEvent,
  pullRequestDiffInitialPosition,
} from "./pullRequestDiffDebug";
import { usePullRequestDiffHighlightFiles } from "./usePullRequestDiffHighlightFiles";
import { isTestChangedFile } from "@yunoo/shared/changedFileKind";
import {
  useFocusEffect,
  useNavigation,
  useRoute,
  type StaticScreenProps,
} from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { RegistryContext, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@yunoo/client-runtime/state/runtime";
import {
  pullRequestReviewKey,
  reviewDraftReplacement,
} from "@yunoo/client-runtime/pull-request-review-drafts";
import {
  EnvironmentId,
  ProjectId,
  type PullRequestDetail,
  type PullRequestListEntry,
  type PullRequestSummary,
} from "@yunoo/contracts";
import { PullRequestOverviewLoading } from "./PullRequestOverviewLoading";
import { pullRequestStatus } from "./pullRequestStatus";
import { use, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { AppBar, type AppBarMenu } from "../../components/ui/AppBar";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import { useAndroidWorkspaceBack } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { EmptyState } from "../../components/ui/EmptyState";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { SymbolView } from "../../components/ui/AppSymbol";
import { PullRequestGlyph } from "./pullRequestGlyphs";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { RelativeTime } from "../../components/RelativeTime";
import { usePullRequestConnected } from "./usePullRequestConnected";
import { usePullRequestLiveChecks } from "./usePullRequestLiveChecks";
import { pullRequestLabelColor } from "./pullRequestList";
import { PullRequestReactions } from "./PullRequestReactions";
import { composerPullRequests } from "../../state/pull-requests";
import { useEnvironmentQuery } from "../../state/query";
import { SourceControlAppAccessNotice } from "./SourceControlAppAccessNotice";
import { usePullToRefresh } from "../../state/use-pull-to-refresh";
import {
  resolveNativeReviewDiffView,
  type NativeReviewDiffViewHandle,
  type NativeReviewDiffViewProps,
} from "../diffs/nativeReviewDiffSurface";
import {
  getCachedNativeReviewDiffData,
  NATIVE_REVIEW_DIFF_CONTENT_WIDTH,
} from "../review/nativeReviewDiffAdapter";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useAppearanceCodeSurface } from "../settings/appearance/useAppearanceCodeSurface";
import { useNativeReviewDiffBridge } from "../review/useNativeReviewDiffBridge";
import {
  PullRequestActionToolbar,
  PullRequestCardGroup,
  usePullRequestVerticalControls,
} from "./PullRequestControls";
import {
  pullRequestParams,
  pullRequestTarget as requestTarget,
  usePullRequestDiff,
  usePullRequestDiffEntry,
  type PullRequestDiffParams,
  type PullRequestParams,
} from "./usePullRequestDiff";
import {
  PullRequestAvatar,
  PullRequestDiffStats,
  PullRequestReadStatus,
} from "./PullRequestPresentation";
import { usePullRequestFilesSection } from "./PullRequestFiles";
import { PullRequestDescription } from "./PullRequestDescription";
import { PullRequestMediaVisibleContext } from "./PullRequestMedia";
import { PullRequestMarkdownRepository } from "./PullRequestMarkdown";
import {
  PullRequestStatusMenu,
  PullRequestChecksRow,
  PullRequestBranchRow,
  PullRequestReviewersRow,
} from "./PullRequestStatusRows";
import { PullRequestMergeControls } from "./PullRequestMergeControls";
import { PullRequestStackCard } from "./PullRequestStackCard";
import { usePullRequestStack, type PullRequestStackState } from "./usePullRequestStack";
import { usePullRequestEnvironmentFallback } from "./usePullRequestEnvironmentFallback";
import { subscribePullRequestFileJump } from "./pullRequestFileJump";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { WorkflowRunsAbout } from "../workflows/WorkflowRunsAbout";
import { useInFramePage } from "../../new-design/frame/new-frame-context";
import { changedFileName, CodeFileActions, CodeFileTitle } from "../../new-design/review/CodeFile";
import { NdPullRequestPage } from "../../new-design/review/NdPullRequestPage";
import { usePullRequestActivityRows } from "./usePullRequestActivityRows";
import { usePullRequestMenu } from "./usePullRequestMenu";

function PullRequestIdentity(props: {
  readonly pr: PullRequestDetail | PullRequestListEntry | PullRequestSummary;
  readonly params: PullRequestParams;
}) {
  const { pr } = props;
  const gt = useGT();
  const messages = useMessages();
  const status = pullRequestStatus({ state: pr.state, isDraft: pr.isDraft === true }, messages);
  return (
    <View className="gap-3">
      <View className="flex-row flex-wrap items-center gap-2">
        {"capabilities" in pr ? (
          <PullRequestStatusMenu pr={pr} params={props.params} />
        ) : (
          <View className="min-h-8 flex-row items-center gap-1.5">
            <SymbolView name={status.icon} size={14} tintColorClassName={status.tint} />
            <Text className={`text-xs font-yunoo-medium ${status.text}`}>{status.label}</Text>
          </View>
        )}
        {"visibility" in pr && pr.visibility === "private" ? (
          <View className="flex-row items-center gap-1">
            <SymbolView
              name={PullRequestGlyph.private}
              size={12}
              tintColorClassName="accent-icon-muted"
            />
            <Text className="text-xs font-yunoo-medium text-foreground-muted">{gt`Private`}</Text>
          </View>
        ) : null}
        <PullRequestDiffStats additions={pr.additions ?? 0} deletions={pr.deletions ?? 0} compact />
        {"changedFiles" in pr && pr.changedFiles !== undefined ? (
          <Text className="text-2xs text-foreground-muted">
            {gt`${plural(
              { count: pr.changedFiles },
              {
                one: part`${{ count: pr.changedFiles }} file`,
                other: part`${{ count: pr.changedFiles }} files`,
              },
            )}`}
          </Text>
        ) : (
          <View className="h-3 w-12 rounded bg-subtle-strong" />
        )}
      </View>
      <Text selectable className="text-xl font-yunoo-bold leading-7">
        {pr.title}
      </Text>
      <View className="flex-row items-center gap-2">
        <PullRequestAvatar actor={pr.author ?? null} size={20} />
        <Text className="min-w-0 flex-1 text-xs font-yunoo-medium" numberOfLines={1}>
          {pr.author?.login ?? gt`Unknown author`}
        </Text>
        <Text className="shrink text-right text-2xs text-foreground-muted" numberOfLines={1}>
          <T>
            Updated{" "}
            <Var>
              <RelativeTime timestamp={pr.updatedAt} />
            </Var>{" "}
            ago
          </T>
        </Text>
      </View>
      <View className="flex-row items-start gap-1.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Copy base branch ${{ branch: pr.baseBranch }}`}
          onPress={() => void Clipboard.setStringAsync(pr.baseBranch)}
          className="min-w-0 shrink active:opacity-70"
          hitSlop={8}
        >
          <Text className="font-mono text-2xs text-foreground-muted">{pr.baseBranch}</Text>
        </Pressable>
        <View className="pt-0.5">
          <SymbolView name="arrow.left" size={11} tintColorClassName="accent-icon-muted" />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Copy head branch ${{ branch: pr.headBranch }}`}
          onPress={() => void Clipboard.setStringAsync(pr.headBranch)}
          className="min-w-0 shrink active:opacity-70"
          hitSlop={8}
        >
          <Text className="font-mono text-2xs text-foreground-muted">{pr.headBranch}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function PullRequestLabels(props: {
  readonly pr: PullRequestDetail;
  readonly params: PullRequestParams;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const connected = usePullRequestConnected(props.params.environmentId);
  const canWrite = useAtomValue(
    composerPullRequests.setLabels.permissionAtom(requestTarget(props.params).environmentId),
  );
  const editable =
    connected &&
    canWrite &&
    props.pr.capabilities.labels === true &&
    props.pr.viewerPermissions.labels !== false;
  if (!props.pr.labels.length && !editable) return null;
  return (
    <Animated.View layout={PR_ROW_LAYOUT} className="flex-row flex-wrap gap-2">
      {props.pr.labels.map((label) => {
        const color = pullRequestLabelColor(label.color);
        // Tinted like the list row's label pills, at the overview's chip size.
        return (
          <View
            key={label.name}
            className="max-w-full flex-row items-center gap-1.5 rounded-2xl bg-grouped-card px-3 py-1"
            style={color ? { backgroundColor: `${color}20` } : undefined}
          >
            {color ? (
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
            ) : null}
            <Text textRole="caption" className="shrink text-foreground-muted" numberOfLines={1}>
              {label.name}
            </Text>
          </View>
        );
      })}
      {editable ? (
        <Chip
          label={
            props.pr.labels.length ? gt({ context: "verb, edit labels" })`Edit` : gt`Add labels`
          }
          icon="tag"
          size="small"
          accessibilityLabel={gt`Edit labels`}
          onPress={() => navigation.navigate("PullRequestLabels", props.params)}
        />
      ) : null}
    </Animated.View>
  );
}

function PullRequestOverview(props: {
  readonly pr: PullRequestDetail;
  readonly description: ReturnType<typeof usePullRequestDescription>;
  readonly params: PullRequestParams;
  readonly stack: PullRequestStackState;
  readonly onDescriptionLayout: (y: number) => void;
  readonly onDescriptionCollapse: () => void;
  readonly descriptionExpanded: boolean;
  readonly onDescriptionExpandedChange: (expanded: boolean) => void;
}) {
  const { pr } = props;
  return (
    <View className="gap-5">
      <PullRequestStackCard params={props.params} state={props.stack} />
      <PullRequestCardGroup>
        <PullRequestChecksRow pr={pr} params={props.params} />
        <PullRequestReviewersRow pr={pr} params={props.params} />
        <Animated.View layout={PR_ROW_LAYOUT}>
          <PullRequestBranchRow pr={pr} params={props.params} />
        </Animated.View>
        <Animated.View layout={PR_ROW_LAYOUT}>
          <PullRequestMergeControls pr={pr} params={props.params} stack={props.stack} />
        </Animated.View>
      </PullRequestCardGroup>
      <PullRequestLabels pr={pr} params={props.params} />
      <Animated.View
        layout={PR_POSITION_LAYOUT}
        onLayout={(event) => props.onDescriptionLayout(event.nativeEvent.layout.y)}
      >
        <PullRequestDescription
          markdown={props.description.body}
          onTaskListChange={props.description.toggleTask}
          collapse={{
            expanded: props.descriptionExpanded,
            onExpandedChange: props.onDescriptionExpandedChange,
            onCollapse: props.onDescriptionCollapse,
          }}
          footer={<PullRequestReactions params={props.params} />}
        />
      </Animated.View>
      <WorkflowRunsAbout
        environmentId={EnvironmentId.make(props.params.environmentId)}
        item={{
          subject: pr.url,
          pullRequest: {
            projectId: ProjectId.make(props.params.projectId),
            repository: props.params.repository,
            number: props.params.number,
            host:
              props.params.host ?? (URL.canParse(pr.url) ? new URL(pr.url).hostname : undefined),
          },
        }}
      />
    </View>
  );
}

const NO_TAB_ROWS: ReadonlyArray<{ readonly key: string; readonly content: ReactNode }> = [];

function usePullRequestToolbarHeight(bottomInset: number) {
  const { buttonSize } = useAndroidControlSizing();
  return useState(() => (Platform.OS === "android" ? bottomInset + buttonSize + 40 : 0));
}

export function PullRequestRouteScreen({ route }: StaticScreenProps<PullRequestParams>) {
  return useInFramePage() ? (
    <NdPullRequestPage routeParams={route.params} />
  ) : (
    <PullRequestTabs route={route} />
  );
}

function PullRequestTabs({ route }: StaticScreenProps<PullRequestParams>) {
  const returnToList = useAndroidWorkspaceBack();
  const { layout } = useAdaptiveWorkspaceLayout();
  const navigation = useNavigation();
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const [toolbarHeight, setToolbarHeight] = usePullRequestToolbarHeight(insets.bottom);
  const contentTopInset = useContentTopInset();
  // Only iOS lists run under the bottom safe area; Android's floating toolbar pads its own.
  const contentBottomInset = Platform.OS === "ios" ? insets.bottom : 0;
  // A link's query lands on this route; only the pull request's own fields go further.
  const params = useMemo(() => pullRequestParams(route.params), [route.params]);
  usePullRequestEnvironmentFallback(params);
  const connected = usePullRequestConnected(params.environmentId);
  const [chosenSection, setSection] = useState<"overview" | "activity" | "guide">(() => {
    const kind = parsePullRequestAnchor(params.navigationUrl)?.kind;
    return kind === "timeline" || kind === "commits" ? "activity" : "overview";
  });
  const requestedSection = useRef(chosenSection);
  const [listAnimationsReady, setListAnimationsReady] = useState(false);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const filesContent = usePullRequestFilesSection(params);
  const guidesEnabled = useReviewGuidesEnabled(params);
  // The guide tab goes away while guides are off and overview stands in. The pick is kept, so
  // guides coming back (a settings reload, a reconnect) return to the guide the user chose.
  const shown = (tab: typeof chosenSection) =>
    !guidesEnabled && tab === "guide" ? "overview" : tab;
  const section = shown(chosenSection);
  const activity = usePullRequestActivityFilter(parsePullRequestAnchor(params.navigationUrl)?.kind);
  const activityFilter = activity.filter;
  const activityContent = usePullRequestActivityRows(params, activityFilter);
  const scrollOffsets = useRef<Record<string, number>>({});
  // The offset of the tab last shown, and which tab that was: a tab standing in for a hidden guide
  // has its own offset, which only its next scroll would record here.
  const currentScrollOffset = useRef<{ tab: typeof section; offset: number }>({
    tab: "overview",
    offset: -contentTopInset,
  });
  const bodyY = useRef(0);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const scrollViews = useRef<Partial<Record<typeof section, LegendListRef | null>>>({});
  // AnimatedLegendList re-attaches its handle and sets state whenever its ref changes,
  // so an inline ref in the tab map loops the screen into "Maximum update depth exceeded".
  const [listRefs] = useState(() => {
    const listRef = (tab: typeof section) => (list: LegendListRef | null) => {
      scrollViews.current[tab] = list;
    };
    return {
      overview: listRef("overview"),
      guide: listRef("guide"),
      activity: listRef("activity"),
    };
  });
  const selectSection = (next: typeof section) => {
    if (next === section) return;
    const from = shown(requestedSection.current);
    const current =
      currentScrollOffset.current.tab === from
        ? currentScrollOffset.current.offset
        : (scrollOffsets.current[from] ?? -contentTopInset);
    scrollOffsets.current[section] = current;
    const headerEnd = Math.max(-contentTopInset, bodyY.current - contentTopInset);
    const offset = pullRequestTabOffset(current, scrollOffsets.current[next], headerEnd);
    requestedSection.current = next;
    scrollOffsets.current[next] = offset;
    currentScrollOffset.current = { tab: next, offset };
    scrollViews.current[next]?.scrollToOffset({ offset, animated: false });
    setSection(next);
  };
  const followLink = useEffectEvent(() => {
    const target = parsePullRequestAnchor(params.navigationUrl);
    if (target?.kind === "diff" || target?.kind === "code") {
      const commit = pullRequestLinkCommit(params.navigationUrl);
      navigation.navigate("PullRequestFile", {
        ...params,
        path: "",
        ...(commit ? { commit } : {}),
      });
    } else if (target?.kind === "timeline") {
      selectSection("activity");
      activity.showTimeline();
    } else if (target?.kind === "commits") {
      selectSection("activity");
      activity.showCommits();
    } else if (target?.kind === "checks") {
      selectSection("overview");
      // Checks head Overview, which a reused screen may have scrolled past.
      scrollViews.current.overview?.scrollToOffset({ offset: -contentTopInset, animated: false });
    } else if (target?.kind === "summary") {
      selectSection("overview");
    }
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a link selects its native PR section or diff even when the route is reused
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- URL navigation selects the PR section and makes its target visible
    followLink();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- each clicked URL is a fresh navigation request
  }, [params.navigationUrl, params.navigationId]);

  const activityTargetIndex = activityContent.rows.findIndex(
    (row) => row.key === activityContent.targetKey,
  );
  const openedDiscussion = useRef<string | null>(null);
  const positionedActivity = useRef<string | null>(null);
  // Rows above the target measure in after the first jump, so it is held until the user scrolls.
  const heldActivityRow = useRef<number | null>(null);
  const positionActivityRow = (index: number) =>
    void scrollViews.current.activity?.scrollToIndex({
      index,
      viewPosition: 0,
      viewOffset: contentTopInset + 12,
      animated: false,
    });
  const revealActivity = useEffectEvent(() => {
    const key = `${params.navigationUrl}:${params.navigationId ?? 0}`;
    if (activityContent.targetThread && openedDiscussion.current !== key) {
      openedDiscussion.current = key;
      navigation.navigate("PullRequestDiscussion", {
        ...params,
        discussionId: activityContent.targetThread.id,
      });
      return;
    }
    // Later filter or refresh changes move the row; they must not pull the user back to it.
    if (activityTargetIndex >= 0 && positionedActivity.current !== key) {
      positionedActivity.current = key;
      // Its top sits under the app bar; centering a long comment pushed its start off screen.
      heldActivityRow.current = activityTargetIndex + 1;
      positionActivityRow(activityTargetIndex + 1);
    }
  });
  const targetThreadId = activityContent.targetThread?.id;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- reveals the requested activity once its asynchronous rows arrive
  useEffect(() => {
    revealActivity();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- reruns when activity resolves the URL target, even a thread the filter hides
  }, [params.navigationUrl, params.navigationId, activityTargetIndex, targetThreadId]);
  const tabContent = activityContent;
  const filesY = useRef(0);
  const descriptionY = useRef(0);
  const pendingDescriptionJump = useRef(false);
  const pendingFilesJump = useRef(false);
  const detailAtom = composerPullRequests.detail(requestTarget(params));
  const result = useEnvironmentQuery(detailAtom);
  const pullRefresh = usePullToRefresh(detailAtom);
  const { refresh: refreshDetail } = result;
  useFocusEffect(refreshDetail);
  const pr = usePullRequestLiveChecks(params, result.data);
  const summary = params.initialSummary;
  const identity = pr ?? summary;
  const terminology = sourceControlClients.get(identity?.provider).changeRequest;
  const { menu: pullRequestMenu, description } = usePullRequestMenu(params, pr);
  const stack = usePullRequestStack(params, pr);
  const refreshActivity = useAtomRefresh(composerPullRequests.activity(requestTarget(params)));
  const refreshGuide = useAtomRefresh(composerPullRequests.reviewGuide(requestTarget(params)));
  const registry = use(RegistryContext);
  const refresh = () =>
    pullRefresh.onRefresh(async (signal) => {
      const target = requestTarget(params);
      await runAtomCommand(
        registry,
        composerPullRequests.invalidate,
        { environmentId: target.environmentId, input: { reference: target.input } },
        { reportFailure: false },
      );
      if (signal.aborted) return;
      if (guidesEnabled) refreshGuide();
      stack.refresh();
      refreshActivity();
      filesContent.refresh();
    });
  const jumpToFiles = () => {
    scrollViews.current.overview?.scrollToIndex({
      index: 0,
      viewPosition: 0,
      viewOffset: -filesY.current,
      animated: true,
    });
    pendingFilesJump.current = false;
  };
  const openFiles = () => {
    if (section === "overview") jumpToFiles();
    else {
      pendingFilesJump.current = true;
      selectSection("overview");
      if (filesY.current > 0) requestAnimationFrame(jumpToFiles);
    }
  };
  const verticalControls = usePullRequestVerticalControls();
  // Built outside the tab map: an update that leaves a tab's body as it was hands its list the
  // same element, so the list skips re-rendering the body.
  const overviewBody = (
    <View>
      {identity ? (
        <View>
          <SourceControlAppAccessNotice
            environmentId={params.environmentId}
            provider={identity.provider}
            host={params.host}
            repository={params.repository}
          />
          {pr ? (
            <PullRequestOverview
              pr={pr}
              description={description}
              params={params}
              stack={stack}
              descriptionExpanded={descriptionExpanded}
              onDescriptionExpandedChange={setDescriptionExpanded}
              onDescriptionLayout={(y) => {
                descriptionY.current = y;
              }}
              onDescriptionCollapse={() => {
                pendingDescriptionJump.current = true;
              }}
            />
          ) : summary ? (
            <PullRequestOverviewLoading summary={summary} params={params} stack={stack} />
          ) : null}
          <View
            className="mt-8 border-t border-border-subtle pt-3"
            onLayout={(event) => {
              filesY.current = event.nativeEvent.layout.y;
              if (pendingFilesJump.current) {
                requestAnimationFrame(() => {
                  if (shown(requestedSection.current) === "overview") jumpToFiles();
                });
              }
            }}
          >
            {filesContent.header}
          </View>
        </View>
      ) : null}
    </View>
  );
  const guideBody = guidesEnabled ? (
    <View>
      <PullRequestGuideContent params={params} visible={section === "guide"} />
    </View>
  ) : null;
  const activityBody = (
    <View>
      <PullRequestActivityFilters
        value={activityFilter}
        onChange={activity.setFilter}
        hiddenCount={tabContent.hiddenCount}
      />
      <PullRequestReadStatus
        pending={tabContent.pending}
        error={tabContent.error}
        terminology={terminology}
      />
    </View>
  );
  return (
    <PullRequestMarkdownRepository params={params} changeRequest={pr}>
      <View className="flex-1 android:bg-header ios:bg-screen">
        <AppBar
          title={`#${params.number}`}
          subtitle={
            connected ? params.repository : gt`${{ repository: params.repository }} · Offline`
          }
          onBack={layout.usesSplitView ? undefined : returnToList}
          menus={verticalControls ? undefined : [pullRequestMenu]}
        />
        <ScreenContent onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}>
          {(["overview", "guide", "activity"] as const)
            .filter((tab) => tab !== "guide" || guidesEnabled)
            .map((tab) => (
              <View
                key={tab}
                style={[StyleSheet.absoluteFill, { opacity: section === tab ? 1 : 0 }]}
                pointerEvents={section === tab ? "auto" : "none"}
                accessibilityElementsHidden={section !== tab}
                importantForAccessibility={section === tab ? "auto" : "no-hide-descendants"}
              >
                <AnimatedLegendList
                  ref={listRefs[tab]}
                  // The scroll view owns its resting offset. LegendList keeps the first
                  // initialScrollOffset it gets, and the first render has the window's top
                  // inset (0 on the folded iPhone Duo), not the header's.
                  onScrollBeginDrag={
                    tab === "activity"
                      ? () => {
                          heldActivityRow.current = null;
                        }
                      : undefined
                  }
                  onScroll={(event) => {
                    const offset = event.nativeEvent.contentOffset.y;
                    scrollOffsets.current[tab] = offset;
                    if (shown(requestedSection.current) === tab)
                      currentScrollOffset.current = { tab, offset };
                  }}
                  className="flex-1"
                  renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
                  contentInsetAdjustmentBehavior="never"
                  contentInset={
                    Platform.OS === "ios"
                      ? { top: contentTopInset, bottom: contentBottomInset }
                      : undefined
                  }
                  refreshControl={
                    <RefreshControl
                      refreshing={section === tab && pullRefresh.refreshing}
                      onRefresh={refresh}
                    />
                  }
                  alwaysBounceVertical
                  scrollsToTop={section === tab}
                  onItemSizeChanged={({ itemKey }) => {
                    const held = heldActivityRow.current;
                    if (tab === "activity" && held !== null) {
                      // A filter or refresh that moved the row ends the hold.
                      if (held !== activityTargetIndex + 1) heldActivityRow.current = null;
                      else positionActivityRow(held);
                      return;
                    }
                    if (
                      tab !== "overview" ||
                      section !== "overview" ||
                      itemKey !== "overview:body" ||
                      !pendingDescriptionJump.current
                    )
                      return;
                    pendingDescriptionJump.current = false;
                    scrollViews.current.overview?.scrollToIndex({
                      index: 0,
                      viewPosition: 0,
                      viewOffset: -descriptionY.current,
                      animated: false,
                    });
                  }}
                  contentContainerStyle={{
                    paddingHorizontal: 16,
                    paddingTop: 8,
                    paddingBottom: 24 + (Platform.OS === "android" ? toolbarHeight : 0),
                    // Short tabs must still be tall enough to preserve the collapsed header.
                    minHeight: Math.max(
                      0,
                      viewportHeight + headerHeight - contentTopInset - contentBottomInset,
                    ),
                  }}
                  data={[
                    {
                      key: `${tab}:body`,
                      content:
                        tab === "overview"
                          ? overviewBody
                          : tab === "guide"
                            ? guideBody
                            : activityBody,
                    },
                    // Each tab has its own list, so rows keep their own keys and, unchanged,
                    // their identity: a list re-renders only the rows that changed.
                    ...(tab === "overview"
                      ? identity
                        ? filesContent.rows
                        : NO_TAB_ROWS
                      : tab === "activity"
                        ? tabContent.rows
                        : NO_TAB_ROWS),
                  ]}
                  keyExtractor={(row) => row.key}
                  getItemType={(row) => (row.key === `${tab}:body` ? row.key : tab)}
                  // Animating overview fights clipped markdown and collapse scroll correction; file rows can still fade.
                  itemLayoutAnimation={tab === "overview" ? undefined : PR_ROW_LAYOUT}
                  onLoad={() => setListAnimationsReady(true)}
                  renderItem={({ item }) => (
                    <Animated.View
                      key={item.key}
                      entering={
                        listAnimationsReady && item.key !== `${tab}:body` ? PR_ROW_ENTER : undefined
                      }
                      exiting={
                        listAnimationsReady && item.key !== `${tab}:body` ? PR_ROW_EXIT : undefined
                      }
                    >
                      <PullRequestMediaVisibleContext value={section === tab}>
                        {item.content}
                      </PullRequestMediaVisibleContext>
                    </Animated.View>
                  )}
                  recycleItems={false}
                  estimatedItemSize={tab === "overview" ? 64 : 220}
                  maintainVisibleContentPosition={false}
                  ListHeaderComponent={
                    <>
                      <PullRequestReadStatus
                        pending={result.isPending && !identity}
                        error={result.error}
                        terminology={terminology}
                      />
                      {identity ? (
                        <View
                          className="gap-5 pb-5"
                          onLayout={(event) => {
                            bodyY.current = event.nativeEvent.layout.height;
                            setHeaderHeight(event.nativeEvent.layout.height);
                          }}
                        >
                          <PullRequestIdentity pr={identity} params={params} />
                          {/* UIKit draws the tapped control's glass lens outside the hidden
                              tab's opacity, so only the visible tab mounts the control. */}
                          {Platform.OS !== "ios" || section === tab ? (
                            <SegmentedControl
                              options={[
                                { value: "overview", label: gt`Overview` },
                                ...(guidesEnabled
                                  ? [
                                      {
                                        value: "guide" as const,
                                        label: gt({ context: "review guide tab" })`Guide`,
                                      },
                                    ]
                                  : []),
                                { value: "activity", label: gt`Activity` },
                              ]}
                              selected={section}
                              onSelect={selectSection}
                              role="tab"
                              size="compact"
                            />
                          ) : (
                            <View style={{ height: 32 }} />
                          )}
                        </View>
                      ) : null}
                    </>
                  }
                  ListFooterComponent={tab === "overview" ? filesContent.footer : null}
                />
              </View>
            ))}
        </ScreenContent>
        <PullRequestActionToolbar
          pr={pr}
          params={params}
          menu={pullRequestMenu}
          onOpenFiles={openFiles}
          onHeightChange={setToolbarHeight}
        />
      </View>
    </PullRequestMarkdownRepository>
  );
}

type PullRequestFileRouteProps = StaticScreenProps<
  PullRequestDiffParams & {
    readonly path: string;
    readonly replacingDraftId?: string;
    readonly focus?: GuideDiffFocus;
  }
>;

export function PullRequestFileRouteScreen(props: PullRequestFileRouteProps) {
  const navigation =
    useNavigation<NativeStackNavigationProp<ReactNavigation.RootParamList, "PullRequestFile">>();
  const ready = usePullRequestDiffEntry(navigation);
  const gt = useGT();
  if (ready) return <PullRequestFileRouteContent {...props} />;
  const title = props.route.params.commit ? gt`Commit changes` : gt`Changes`;
  return (
    <View className="flex-1 bg-screen">
      <AppBar title={title} onBack={() => navigation.goBack()} />
      <View className="flex-1 items-center justify-center">
        <AppActivityIndicator accessibilityLabel={gt`Loading changes`} />
      </View>
    </View>
  );
}

function PullRequestFileRouteContent({ route }: PullRequestFileRouteProps) {
  const navigation = useNavigation();
  const gt = useGT();
  const messages = useMessages();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const [toolbarHeight, setToolbarHeight] = usePullRequestToolbarHeight(insets.bottom);
  // The new design reads one file at a time and goes to the next from the foot of the page.
  const oneFile = useInFramePage();
  const commit = route.params.commit;
  const detail = useEnvironmentQuery(composerPullRequests.detail(requestTarget(route.params)));
  const terminology = sourceControlClients.get(
    (detail.data ?? route.params.initialSummary)?.provider,
  ).changeRequest;
  const result = usePullRequestDiff(route.params, terminology);
  // Other screens open files with the link's params spread in; only the link's own entry follows it.
  const linkAnchor =
    route.params.path === "" &&
    (route.params.commit ?? null) === pullRequestLinkCommit(route.params.navigationUrl)
      ? parsePullRequestAnchor(route.params.navigationUrl)
      : null;
  const linkPath =
    linkAnchor?.kind === "diff" && result.parsed.kind === "files"
      ? result.parsed.files.find((file) => pullRequestDiffPathMatches(linkAnchor.digest, file.path))
          ?.path
      : undefined;
  const viewed = usePullRequestFilesViewed(route.params, commit ? null : detail.data);
  const reviewDraft = usePullRequestReviewDraft(route.params);
  const [pickedPath, setJumpPath] = useState<string | null>(null);
  const filter = usePullRequestFileFilter(
    result.parsed,
    viewed,
    linkPath ?? (route.params.path || undefined),
    [
      route.params.path,
      ...reviewDraft.draft.comments.map((comment) => comment.path),
      ...(pickedPath ? [pickedPath] : []),
    ],
  );
  const { refresh: refreshDetail } = detail;
  useFocusEffect(refreshDetail);
  const { loadMore } = result;
  const wantedPath = pickedPath ?? linkPath ?? route.params.path;
  // Until its page has loaded, a file asked for by name is waited for rather than replaced.
  const awaited =
    wantedPath !== "" &&
    result.nextCursor !== null &&
    !(
      result.parsed.kind === "files" && result.parsed.files.some((file) => file.path === wantedPath)
    );
  const parsed = useMemo(
    () => (oneFile ? onlyPullRequestFile(filter.parsed, wantedPath, awaited) : filter.parsed),
    [oneFile, filter.parsed, wantedPath, awaited],
  );
  const [commitViewedPaths, setCommitViewedPaths] = useState<ReadonlySet<string>>(() => new Set());
  const permissions = usePullRequestPermissions(route.params, detail.data);
  const scopeKey = pullRequestReviewKey(route.params);
  const [diffHead, setDiffHead] = useState({ scopeKey, sha: detail.data?.headSha ?? null });
  if (diffHead.scopeKey !== scopeKey || (!diffHead.sha && detail.data?.headSha))
    setDiffHead({ scopeKey, sha: detail.data?.headSha ?? null });
  const staleDiff = Boolean(
    !commit && diffHead.sha && detail.data?.headSha && diffHead.sha !== detail.data.headSha,
  );
  const canCommentOnDiff =
    permissions.canInlineComment &&
    !commit &&
    !staleDiff &&
    !detail.isPending &&
    !result.isPending &&
    !result.withheldRefetching &&
    !result.error;
  const activity = useEnvironmentQuery(composerPullRequests.activity(requestTarget(route.params)));
  const baseData = useMemo(() => getCachedNativeReviewDiffData({ parsedDiff: parsed }), [parsed]);
  const highlightFiles = usePullRequestDiffHighlightFiles(route.params, parsed, baseData.files);
  const data = useMemo(
    () =>
      annotatePullRequestDiff(
        { ...baseData, files: highlightFiles },
        staleDiff || commit ? [] : (activity.data?.reviewThreads ?? []),
        commit ? [] : reviewDraft.draft.comments,
        diffHead.sha ?? undefined,
        messages,
      ),
    [
      baseData,
      highlightFiles,
      staleDiff,
      commit,
      activity.data?.reviewThreads,
      reviewDraft.draft.comments,
      diffHead.sha,
      messages,
    ],
  );
  const viewedIds = data.files
    .filter((file) => (commit ? commitViewedPaths.has(file.path) : viewed.isViewed(file.path)))
    .map((file) => file.id);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const selectedRow = data.rows.find((row) => row.id === selectedRowId);
  const selectedFile = data.files.find((file) => file.id === selectedRow?.fileId);
  const { draftId: replacingDraftId, resetOnReload } = reviewDraftReplacement(
    reviewDraft.draft,
    reviewDraft.ready ? diffHead.sha : null,
    route.params.replacingDraftId,
  );
  const commentOnLine = (rowId = selectedRowId) => {
    const row = data.rows.find((row) => row.id === rowId);
    const file = data.files.find((file) => file.id === row?.fileId);
    if (!row || !file || !diffHead.sha || !canCommentOnDiff) return;
    const position = reviewPosition(row);
    if (!position) return;
    const oldPath =
      parsed.kind === "files"
        ? parsed.files.find((entry) => entry.id === file.id)?.previousPath
        : null;
    navigation.navigate("PullRequestInlineComment", {
      ...route.params,
      ...(replacingDraftId ? { draftId: replacingDraftId } : {}),
      path: file.path,
      ...(oldPath ? { oldPath } : {}),
      position,
      headSha: diffHead.sha,
      code: row.content ?? "",
    });
  };
  const jumpPath = wantedPath;
  const requestedFile =
    result.parsed.kind === "files"
      ? result.parsed.files.find((file) => file.path === jumpPath)
      : undefined;
  const targetFile =
    data.files.find((file) => file.path === jumpPath) ??
    (linkAnchor?.kind === "diff" && !linkPath
      ? undefined
      : !jumpPath || requestedFile
        ? data.files[0]
        : undefined);
  const linkRange = pickedPath === null && linkAnchor?.kind === "diff" ? linkAnchor.range : null;
  const range =
    linkRange &&
    resolvePullRequestAnchorRange(linkRange, (line) =>
      data.rows.some(
        (row) =>
          row.fileId === targetFile?.id && row.change === "delete" && row.oldLineNumber === line,
      ),
    );
  const focus =
    // Another file was chosen since, and these lines are not its own.
    (oneFile && pickedPath !== null ? undefined : route.params.focus) ??
    (range
      ? {
          side: range.side === "left" ? ("old" as const) : ("new" as const),
          start: range.start,
          end: range.end,
          endSide: range.endSide === "left" ? ("old" as const) : ("new" as const),
        }
      : undefined);
  const focusedRows = guideFocusedRows(data.rows, targetFile?.id, focus);
  const focusIndex = focusedRows.length
    ? data.rows.findIndex((row) => row.id === focusedRows[0]?.id)
    : -1;
  const [foldChoices, setFoldChoices] = useState<FileDiffFoldChoices>(() => new Map());
  const [foldScope, setFoldScope] = useState(`${scopeKey}:${commit ?? "all"}`);
  const [revealedFileId, setRevealedFileId] = useState<string | null>(null);
  if (foldScope !== `${scopeKey}:${commit ?? "all"}`) {
    setFoldScope(`${scopeKey}:${commit ?? "all"}`);
    setFoldChoices(new Map());
    setRevealedFileId(null);
  }
  const requestedFileId =
    (jumpPath ? data.files.find((file) => file.path === jumpPath)?.id : null) ?? null;
  // A linked file must stay open if its Viewed response arrives after the first native draw.
  if (requestedFileId !== revealedFileId) {
    setRevealedFileId(requestedFileId);
    if (requestedFileId)
      setFoldChoices((current) => withFileDiffFold(current, requestedFileId, false));
  }
  const viewedIdSet = new Set(viewedIds);
  // A file opened on its own is there to be read, even again.
  const foldsViewed = (id: string) => !oneFile && viewedIdSet.has(id);
  const collapsedIds = data.files
    .filter((file) => isFileDiffCollapsed(file.id, null, foldChoices, foldsViewed(file.id)))
    .map((file) => file.id);
  const [visibleFileId, setVisibleFileId] = useState<string | null>(null);
  const nativeView = useRef<NativeReviewDiffViewHandle>(null);
  // The filters the current jump was made under. Hiding or showing files replaces the rows,
  // so a jump made under other filters has to run again. Native applies the entry
  // destination before its first viewport, so the first one counts as made.
  const filterChoice = {
    hideTestFiles: filter.hideTestFiles,
    hideViewedFiles: filter.hideViewedFiles,
  };
  const jumpedUnder = useRef<typeof filterChoice | null>(targetFile ? filterChoice : null);
  const hasTestFiles =
    result.parsed.kind === "files" &&
    result.parsed.files.some((file) => isTestChangedFile(file.path));
  const jumpStarted = () =>
    jumpedUnder.current !== null &&
    (!hasTestFiles || jumpedUnder.current.hideTestFiles === filter.hideTestFiles) &&
    (!filter.viewedCount || jumpedUnder.current.hideViewedFiles === filter.hideViewedFiles);
  const scrollToFile = (fileId: string) => {
    if (!nativeView.current) return;
    jumpedUnder.current = filterChoice;
    void nativeView.current.scrollToFile(fileId, false).catch(() => {
      jumpedUnder.current = null;
    });
  };
  const routeKey = useRoute().key;
  const jumpToFile = useEffectEvent((path: string) => {
    setJumpPath(path);
    setSelectedRowId(null);
    jumpedUnder.current = null;
    const file = data.files.find((entry) => entry.path === path);
    if (!file) return;
    setFoldChoices((current) => withFileDiffFold(current, file.id, false));
    scrollToFile(file.id);
  });
  // Subscribed for the whole screen, so a pick made while the diff is still loading is kept for
  // the first draw.
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- subscribes to pull request file jump requests for the screen's lifetime
  useEffect(() => subscribePullRequestFileJump(routeKey, (path) => jumpToFile(path)), [routeKey]);
  const { nativeReviewDiffStyle } = useAppearanceCodeSurface();
  const { themeAppearance, appearance, setCodeWordBreak } = useAppearancePreferences();
  const allFiles = filter.parsed.kind === "files" ? filter.parsed.files : [];
  const currentPath = (targetFile ?? (oneFile ? data.files[0] : undefined))?.path;
  const bridge = useNativeReviewDiffBridge({
    threadKey: null,
    sectionId: `pull-request:${route.params.repository}:${route.params.number}:${commit ?? "all"}${oneFile ? `:${currentPath ?? ""}` : ""}`,
    diff: result.patch,
    data,
    collapsedFileIds: collapsedIds,
    viewedFileIds: viewedIds,
    selectedRowIds: selectedRowId ? [selectedRowId] : focusedRows.map((row) => row.id),
    canHighlight: true,
  });
  const [NativeDiffView] = useState(() => resolveNativeReviewDiffView());
  const fileIndex = allFiles.findIndex((file) => file.path === currentPath);
  const currentFile = allFiles[fileIndex];
  const nextFile = allFiles[fileIndex + 1];
  const needsMore = !targetFile || (oneFile && !nextFile);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- requests the next page of the paged diff query until the jump target file, or the file read next, has loaded
  useEffect(() => {
    if (needsMore) loadMore();
  }, [needsMore, loadMore]);
  const lastFileRowIndex = data.rows.findLastIndex((row) => row.kind === "file");
  const lastFileId = data.rows[lastFileRowIndex]?.fileId;
  const lastShownRowIndex =
    lastFileId && collapsedIds.includes(lastFileId) ? lastFileRowIndex : data.rows.length - 1;
  const onDebug: NonNullable<NativeReviewDiffViewProps["onDebug"]> = (event) =>
    handlePullRequestDiffDebugEvent(event, {
      rowCount: data.rows.length,
      lastShownRowIndex,
      targetFileId: targetFile?.id,
      focusIndex,
      isIos: Platform.OS === "ios",
      nativeView,
      jumpStarted,
      setJumpStarted: (started) => {
        jumpedUnder.current = started ? filterChoice : null;
      },
      onDebug: bridge.onDebug,
      loadMore,
    });
  const onToggleFile: NonNullable<NativeReviewDiffViewProps["onToggleFile"]> = (event) => {
    const id = event.nativeEvent.fileId;
    if (!id) return;
    setFoldChoices((current) =>
      withFileDiffFold(current, id, !isFileDiffCollapsed(id, null, current, foldsViewed(id))),
    );
  };
  const visibleFile = data.files.find((file) => file.id === visibleFileId) ?? targetFile;
  const keepVisibleFile = () => {
    setJumpPath(visibleFile?.path ?? route.params.path);
    setSelectedRowId(null);
  };
  const toggleTestFiles = () => {
    keepVisibleFile();
    filter.toggle();
  };
  const toggleViewedFiles = () => {
    keepVisibleFile();
    filter.toggleViewedFiles();
  };
  const title = commit ? gt`Commit changes` : gt`Changes`;
  const reportedFileCount =
    filter.hideTestFiles || filter.hiddenViewedCount
      ? undefined
      : commit
        ? activity.data?.commits.find((entry) => entry.oid === commit)?.changedFiles
        : detail.data?.changedFiles;
  const seekingFile = !targetFile && result.nextCursor !== null;
  const loadingDiff = (result.isPending && !data.rows.length) || (seekingFile && !result.error);
  const verticalControls = usePullRequestVerticalControls();
  const diffMenu: AppBarMenu = {
    title: gt`Diff options`,
    icon: "ellipsis",
    items: [
      ...(permissions.verdicts.length
        ? [
            {
              id: "submit-review",
              title: gt`Submit review`,
              icon: "text.bubble",
              onPress: () =>
                navigation.navigate("PullRequestReview", {
                  ...route.params,
                  mode: "review",
                  reviewedHeadSha: diffHead.sha ?? undefined,
                }),
            },
          ]
        : []),
      ...(permissions.canComment
        ? [
            {
              id: "comment-on-pr",
              title: gt`Add comment`,
              icon: "plus.bubble",
              onPress: () =>
                navigation.navigate("PullRequestReview", {
                  ...route.params,
                  mode: "comment",
                }),
            },
          ]
        : []),
      {
        id: "word-wrap",
        title: gt`Word wrap`,
        icon: "text.alignleft",
        selected: appearance.codeWordBreak,
        onPress: () => setCodeWordBreak(!appearance.codeWordBreak),
      },
      {
        id: "hide-tests",
        title: gt`Hide test files`,
        icon: "line.3.horizontal.decrease",
        selected: filter.hideTestFiles,
        onPress: toggleTestFiles,
      },
      ...(filter.canHideViewedFiles
        ? [
            {
              id: "hide-viewed",
              title: gt`Hide viewed files`,
              icon: "eye.slash",
              selected: filter.hideViewedFiles,
              onPress: toggleViewedFiles,
            },
          ]
        : []),
      ...(selectedRow && selectedFile && canCommentOnDiff
        ? [
            {
              id: "comment",
              title: replacingDraftId ? gt`Move draft to this line` : gt`Add review comment`,
              icon: "bubble.left",
              onPress: () => commentOnLine(),
            },
          ]
        : []),
      ...(selectedRow && selectedFile
        ? [
            {
              id: "copy",
              title: gt`Copy line`,
              icon: "document.on.document",
              onPress: () => void Clipboard.setStringAsync(selectedRow.content ?? ""),
            },
          ]
        : []),
    ],
  };
  const canMarkRead = commit !== undefined || viewed.canToggle;
  const alreadyRead =
    currentPath !== undefined &&
    (commit ? commitViewedPaths.has(currentPath) : viewed.isViewed(currentPath));
  const markCommitFile = (path: string) =>
    setCommitViewedPaths((current) => {
      const next = new Set(current);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  const readNext = () => {
    if (!nextFile && result.nextCursor) {
      if (result.error) result.retry();
      else loadMore();
      return;
    }
    if (currentPath !== undefined && canMarkRead && !alreadyRead) {
      if (commit) markCommitFile(currentPath);
      else void viewed.toggle(currentPath);
    }
    if (!nextFile) {
      navigation.goBack();
      return;
    }
    setJumpPath(nextFile.path);
    setSelectedRowId(null);
    jumpedUnder.current = null;
  };
  const openFiles = () => navigation.navigate("PullRequestFiles", route.params);
  const fileCount = Math.max(reportedFileCount ?? 0, allFiles.length);
  const subtitle = `${commit ? commit.slice(0, 7) : `#${route.params.number}`} · ${gt`${plural(
    { count: Math.max(reportedFileCount ?? 0, data.files.length) },
    {
      one: part`${{ count: Math.max(reportedFileCount ?? 0, data.files.length) }} file`,
      other: part`${{ count: Math.max(reportedFileCount ?? 0, data.files.length) }} files`,
    },
  )}`}${
    filter.hideTestFiles && filter.hiddenCount
      ? ` · ${gt`${plural(
          { count: filter.hiddenCount },
          {
            one: part`${{ count: filter.hiddenCount }} test hidden`,
            other: part`${{ count: filter.hiddenCount }} tests hidden`,
          },
        )}`}`
      : ""
  }${
    filter.hiddenViewedCount
      ? ` · ${gt`${plural(
          { count: filter.hiddenViewedCount },
          {
            one: part`${{ count: filter.hiddenViewedCount }} viewed hidden`,
            other: part`${{ count: filter.hiddenViewedCount }} viewed hidden`,
          },
        )}`}`
      : ""
  }`;
  return (
    <View className="flex-1 android:bg-header ios:bg-screen">
      <AppBar
        title={oneFile && currentFile ? changedFileName(currentFile.path) : title}
        titleContent={
          oneFile && currentFile ? (
            <CodeFileTitle file={currentFile} position={fileIndex + 1} total={fileCount} />
          ) : undefined
        }
        subtitle={subtitle}
        actions={
          oneFile
            ? [
                {
                  accessibilityLabel: gt`Changed files`,
                  icon: "doc.text.magnifyingglass",
                  onPress: openFiles,
                },
              ]
            : undefined
        }
        onBack={() => navigation.goBack()}
        menus={verticalControls && !oneFile ? undefined : [diffMenu]}
      />
      {replacingDraftId ? (
        <Text className="px-4 py-2 text-xs text-foreground-muted">
          <T>Select a current line, then choose “Move draft to this line” from its menu.</T>
        </Text>
      ) : null}
      {viewed.error ? (
        <Text className="px-4 py-2 text-xs text-danger-foreground">{viewed.error}</Text>
      ) : null}
      {staleDiff ? (
        <View
          className="flex-row items-center gap-2 px-4 py-2"
          style={{ paddingTop: contentTopInset + 8 }}
        >
          <Text className="min-w-0 flex-1 text-xs text-foreground-muted">
            <T>The branch changed. Reload before adding line comments.</T>
          </Text>
          <Button
            label={gt`Reload changes`}
            onPress={() => {
              if (resetOnReload) navigation.setParams(resetOnReload);
              result.refresh();
              setDiffHead({ scopeKey, sha: detail.data?.headSha ?? null });
              jumpedUnder.current = null;
              setSelectedRowId(null);
              setFoldChoices(new Map());
            }}
          />
        </View>
      ) : null}
      <ScreenContent>
        <View className="flex-1" collapsable={false}>
          {loadingDiff || result.error ? (
            <View style={{ paddingTop: staleDiff ? 0 : contentTopInset }}>
              <PullRequestReadStatus
                pending={loadingDiff}
                error={result.error}
                terminology={terminology}
              />
            </View>
          ) : null}
          {NativeDiffView && data.rows.length && !seekingFile ? (
            <View className="flex-1" collapsable={false}>
              <NativeDiffView
                {...pullRequestDiffInitialPosition(targetFile?.id, focusIndex)}
                nativeViewRef={nativeView}
                refreshing={result.refreshing}
                onPullToRefresh={result.onPullRefresh}
                style={StyleSheet.absoluteFill}
                loadingFallback={
                  <PullRequestReadStatus pending error={null} terminology={terminology} />
                }
                rowsJson={bridge.rowsJson}
                themeJson={bridge.themeJson}
                styleJson={bridge.styleJson}
                tokensPatchJson={bridge.tokensPatchJson}
                tokensResetKey={bridge.tokensResetKey}
                collapsedFileIdsJson={bridge.collapsedFileIdsJson}
                onDebug={onDebug}
                viewedFileIdsJson={bridge.viewedFileIdsJson}
                selectedRowIdsJson={bridge.selectedRowIdsJson}
                onPressLine={(event) => {
                  const rowId = event.nativeEvent.rowId ?? null;
                  setSelectedRowId(rowId);
                  if (event.nativeEvent.gesture !== "longPress") commentOnLine(rowId);
                }}
                onToggleViewedFile={(event) => {
                  const file = data.files.find((file) => file.id === event.nativeEvent.fileId);
                  if (!file || (!commit && !viewed.canToggle)) return;
                  setFoldChoices((current) => withFileDiffFold(current, file.id, undefined));
                  if (commit) markCommitFile(file.path);
                  else void viewed.toggle(file.path);
                }}
                onPressNotice={(event) => {
                  const file = data.files.find((file) => file.id === event.nativeEvent.fileId);
                  if (file) result.loadWithheldFile(file.path);
                }}
                onToggleComment={(event) => {
                  const id = event.nativeEvent.commentId;
                  if (id?.startsWith("discussion:"))
                    navigation.navigate("PullRequestDiscussion", {
                      ...route.params,
                      discussionId: id.slice("discussion:".length),
                    });
                  if (id?.startsWith("draft:")) {
                    const draft = reviewDraft.draft.comments.find(
                      (draft) => draft.id === id.slice("draft:".length),
                    );
                    if (draft)
                      navigation.navigate("PullRequestInlineComment", {
                        ...route.params,
                        ...draft,
                        draftId: draft.id,
                      });
                  }
                }}
                onToggleFile={onToggleFile}
                onVisibleFileChange={(event) => setVisibleFileId(event.nativeEvent.fileId ?? null)}
                appearanceScheme={themeAppearance}
                rowHeight={nativeReviewDiffStyle.rowHeight}
                contentWidth={NATIVE_REVIEW_DIFF_CONTENT_WIDTH}
                contentInsetTop={staleDiff ? 0 : contentTopInset}
                contentInsetBottom={
                  oneFile ? 0 : Platform.OS === "android" ? toolbarHeight : insets.bottom
                }
                contentResetKey={`pull-request:${route.params.environmentId}:${route.params.repository}:${route.params.number}:${commit ?? "all"}${oneFile ? `:${currentPath ?? ""}` : ""}`}
              />
            </View>
          ) : filter.hiddenViewedCount > 0 &&
            !data.rows.length &&
            !result.isPending &&
            !result.error &&
            !seekingFile ? (
            <View style={{ paddingTop: contentTopInset }}>
              <EmptyState
                title={gt`All files are hidden`}
                detail={gt`Viewed files are hidden from this review.`}
                action={
                  <Button
                    label={gt`Show viewed files`}
                    tone="contrast"
                    onPress={filter.showViewedFiles}
                  />
                }
                variant="plain"
              />
            </View>
          ) : filter.hiddenCount > 0 &&
            !data.rows.length &&
            !result.isPending &&
            !result.error &&
            !seekingFile ? (
            <View style={{ paddingTop: contentTopInset }}>
              <EmptyState
                title={gt`Only test files changed`}
                detail={gt`Test files are hidden from this review.`}
                action={
                  <Button label={gt`Show test files`} tone="contrast" onPress={filter.showAll} />
                }
                variant="plain"
              />
            </View>
          ) : !result.isPending && !result.error && !seekingFile ? (
            <EmptyState
              title={gt`Diff unavailable`}
              detail={gt`Open this ${select(
                { term: changeRequestTermKind(terminology) },
                {
                  mr: "merge request",
                  cr: "change request",
                  other: "pull request",
                },
              )} on its provider to view the changes.`}
              variant="plain"
            />
          ) : null}
          {result.nextCursor && result.isPending && data.rows.length && !seekingFile ? (
            <View className="flex-row items-center justify-center gap-2 py-2">
              <AppActivityIndicator size="small" />
              <Text className="text-xs text-foreground-muted">
                <T>Loading more files…</T>
              </Text>
            </View>
          ) : null}
          {result.error && result.nextCursor ? (
            <View className="self-center">
              <Button
                label={gt`Retry loading remaining files`}
                tone="text"
                onPress={result.retry}
              />
            </View>
          ) : null}
          {parsed.kind === "files" && parsed.notice ? (
            <Text className="px-4 py-2 text-2xs text-foreground-muted">{parsed.notice}</Text>
          ) : null}
        </View>
      </ScreenContent>
      {oneFile ? (
        <CodeFileActions
          canMarkRead={canMarkRead}
          hasNext={nextFile !== undefined || result.nextCursor !== null}
          loading={!nextFile && result.nextCursor !== null && result.isPending}
          onNext={readNext}
        />
      ) : (
        <PullRequestActionToolbar
          pr={detail.data}
          params={route.params}
          reviewedHeadSha={diffHead.sha ?? undefined}
          filePath={visibleFile?.path}
          menu={diffMenu}
          onOpenFiles={openFiles}
          onHeightChange={setToolbarHeight}
        />
      )}
    </View>
  );
}
