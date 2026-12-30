import { RegistryContext, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { runAtomCommand } from "@yunoo/client-runtime/state/runtime";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import {
  EnvironmentId,
  ProjectId,
  type PullRequestActivity,
  type PullRequestDetail,
} from "@yunoo/contracts";
import { parsePullRequestAnchor, pullRequestLinkCommit } from "@yunoo/shared/pullRequestAnchor";
import * as Clipboard from "expo-clipboard";
import { part, plural, select, useGT, useMessages } from "gt-react-native";
import { use, useEffect, useEffectEvent, useMemo, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar, type AppBarMenu, type AppBarMenuItem } from "../../components/ui/AppBar";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useAndroidWorkspaceBack } from "../../features/layout/workspace/useAndroidWorkspaceNavigation";
import { useReviewGuidesEnabled } from "../../features/pull-requests/guide/useReviewGuide";
import {
  PR_ACTION_ICONS,
  pullRequestActionLabel,
} from "../../features/pull-requests/pullRequestActions";
import { PullRequestDescription } from "../../features/pull-requests/PullRequestDescription";
import { PullRequestGlyph } from "../../features/pull-requests/pullRequestGlyphs";
import { PullRequestMarkdownRepository } from "../../features/pull-requests/PullRequestMarkdown";
import { PullRequestReadStatus } from "../../features/pull-requests/PullRequestPresentation";
import { PullRequestReactions } from "../../features/pull-requests/PullRequestReactions";
import {
  pullRequestChecksSummary,
  pullRequestReviewSummary,
} from "../../features/pull-requests/pullRequestStatus";
import { SourceControlAppAccessNotice } from "../../features/pull-requests/SourceControlAppAccessNotice";
import { usePullRequestAgentActions } from "../../features/pull-requests/usePullRequestAgentActions";
import { usePullRequestConnected } from "../../features/pull-requests/usePullRequestConnected";
import {
  pullRequestParams,
  pullRequestTarget,
  type PullRequestParams,
} from "../../features/pull-requests/usePullRequestDiff";
import { usePullRequestEnvironmentFallback } from "../../features/pull-requests/usePullRequestEnvironmentFallback";
import { useHideTestFilesPreference } from "../../features/pull-requests/usePullRequestFileFilter";
import { usePullRequestLiveChecks } from "../../features/pull-requests/usePullRequestLiveChecks";
import { usePullRequestMenu } from "../../features/pull-requests/usePullRequestMenu";
import { usePullRequestMerge } from "../../features/pull-requests/usePullRequestMerge";
import { usePullRequestReviewDraft } from "../../features/pull-requests/usePullRequestReviewDraft";
import {
  usePullRequestStack,
  type PullRequestStackState,
} from "../../features/pull-requests/usePullRequestStack";
import { WorkflowRunsAbout } from "../../features/workflows/WorkflowRunsAbout";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { composerPullRequests } from "../../state/pull-requests";
import { useEnvironmentQuery } from "../../state/query";
import { usePullToRefresh } from "../../state/use-pull-to-refresh";
import { ND } from "../metrics";
import { NdPageActions, NdPill } from "../NdPill";
import { NdRow } from "../NdRow";
import { NdText } from "../NdText";
import { WhoFace } from "../lists/IssueParts";
import { LineCounts } from "./CodeFile";
import { MergeSheet } from "./MergeSheet";
import { PullRequestTitle, usePullRequestSubtitle } from "./PullRequestTitle";
import { openRemarks, remarkLine } from "./remarks";
import {
  AskSheet,
  BranchSheet,
  ChecksSheet,
  ReviewersSheet,
  StackSheet,
  statusTint,
} from "./StatusSheets";
import { useSheets } from "./useSheets";

/** How many remarks have a row of their own; the timeline has them all. */
const SHOWN_REMARKS = 3;
/** Longer than this, the header cuts a title, so the page says it whole. */
const HEADER_TITLE_LENGTH = 26;

type SheetName = "checks" | "reviewers" | "branch" | "stack" | "ask" | "merge";
/** The page has one of these: two would each let the same action through. */
type Shared = ReturnType<typeof usePullRequestMenu>;
type Sheets = ReturnType<typeof useSheets<SheetName>>;

/**
 * A pull request on one page: what it does, what was said about it, and a row for each thing to
 * look at. Giving a review and merging are at its foot, everything else in its menu.
 */
export function NdPullRequestPage(props: { readonly routeParams: PullRequestParams }) {
  // A link's query lands on this route; only the pull request's own fields go further.
  const params = useMemo(() => pullRequestParams(props.routeParams), [props.routeParams]);
  usePullRequestEnvironmentFallback(params);
  const returnToList = useAndroidWorkspaceBack();
  const navigation = useNavigation();
  const target = pullRequestTarget(params);
  const connected = usePullRequestConnected(params.environmentId);
  const detailAtom = composerPullRequests.detail(target);
  const result = useEnvironmentQuery(detailAtom);
  const { refresh: refreshDetail } = result;
  useFocusEffect(refreshDetail);
  const pr = usePullRequestLiveChecks(params, result.data);
  const known = pr ?? params.initialSummary;
  const activity = useEnvironmentQuery(composerPullRequests.activity(target));
  const stack = usePullRequestStack(params, pr);
  const sheets = useSheets<SheetName>();
  const { menu, description, action, permissions } = usePullRequestMenu(params, pr);
  const extraItems = useMenuItems({ params, pr, stack, sheets, action, permissions });
  const subtitle = usePullRequestSubtitle(known, params.number, connected);
  const pullRefresh = usePullToRefresh(detailAtom);
  const refreshActivity = useAtomRefresh(composerPullRequests.activity(target));
  const registry = use(RegistryContext);
  const refresh = () =>
    void pullRefresh.onRefresh(async (signal) => {
      await runAtomCommand(
        registry,
        composerPullRequests.invalidate,
        { environmentId: target.environmentId, input: { reference: target.input } },
        { reportFailure: false },
      );
      if (signal.aborted) return;
      stack.refresh();
      refreshActivity();
    });
  const followLink = useEffectEvent(() => {
    const link = parsePullRequestAnchor(params.navigationUrl);
    if (link?.kind === "diff" || link?.kind === "code") {
      const commit = pullRequestLinkCommit(params.navigationUrl);
      navigation.navigate("PullRequestFile", {
        ...params,
        path: "",
        ...(commit ? { commit } : {}),
      });
    } else if (link?.kind === "timeline" || link?.kind === "commits") {
      navigation.navigate("PullRequestTimeline", params);
    } else if (link?.kind === "checks") {
      sheets.show("checks");
    }
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a link opens the part of the pull request it names, even when the route is reused
  useEffect(() => {
    followLink();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- each clicked URL is a fresh navigation request
  }, [params.navigationUrl, params.navigationId]);

  const barMenu: AppBarMenu = {
    ...menu,
    items: [
      ...extraItems,
      // The foot of the page has it.
      ...menu.items.filter((item) => item.id !== "submit-review"),
    ],
  };
  return (
    <PullRequestMarkdownRepository params={params} changeRequest={pr}>
      <View className="flex-1 bg-screen">
        <AppBar
          title={known?.title ?? `#${params.number}`}
          subtitle={subtitle}
          titleContent={known ? <PullRequestTitle pr={known} subtitle={subtitle} /> : undefined}
          onBack={returnToList}
          menus={[barMenu]}
        />
        <ScreenContent>
          {/* Not a bare marker: Android wraps a refreshable scroll view, which the marker rejects. */}
          <NativeScrollView
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            refreshControl={
              <RefreshControl refreshing={pullRefresh.refreshing} onRefresh={refresh} />
            }
            contentContainerStyle={{ paddingTop: 8, paddingBottom: 24 }}
          >
            {known ? (
              <SourceControlAppAccessNotice
                environmentId={params.environmentId}
                provider={known.provider}
                host={params.host}
                repository={params.repository}
              />
            ) : null}
            {result.error && !result.isPending ? (
              <PullRequestReadStatus
                pending={false}
                error={result.error}
                terminology={sourceControlClients.get(known?.provider).changeRequest}
              />
            ) : null}
            {known && known.title.length > HEADER_TITLE_LENGTH ? (
              <NdText
                selectable
                weight="semibold"
                style={{ paddingHorizontal: ND.gutter, paddingBottom: 10 }}
              >
                {known.title}
              </NdText>
            ) : null}
            {pr ? (
              <PullRequestRows
                key={pr.url}
                params={params}
                pr={pr}
                description={description}
                activity={activity.data}
                activityError={activity.error}
                sheets={sheets}
              />
            ) : result.error ? null : (
              <AppActivityIndicator className="my-12" colorClassName="accent-nd-muted" />
            )}
          </NativeScrollView>
        </ScreenContent>
        {pr ? (
          <PullRequestFoot
            params={params}
            pr={pr}
            stack={stack}
            sheets={sheets}
            canReview={permissions.verdicts.length > 0}
            activity={activity.data}
            activityError={activity.error}
          />
        ) : null}
      </View>
      {pr ? (
        <PullRequestSheets params={params} pr={pr} stack={stack} sheets={sheets} action={action} />
      ) : null}
    </PullRequestMarkdownRepository>
  );
}

function useCanRequestReviewers(params: PullRequestParams, pr: PullRequestDetail | null) {
  const connected = usePullRequestConnected(params.environmentId);
  const allowed = useAtomValue(
    composerPullRequests.requestReviewers.permissionAtom(EnvironmentId.make(params.environmentId)),
  );
  return (
    connected &&
    allowed &&
    pr?.state === "open" &&
    pr.capabilities.reviewers.request &&
    pr.viewerPermissions.requestReviewers
  );
}

/** What the current screen has as rows and buttons, and the mockup puts in the menu. */
function useMenuItems(props: {
  readonly params: PullRequestParams;
  readonly pr: PullRequestDetail | null;
  readonly stack: PullRequestStackState;
  readonly sheets: Sheets;
  readonly action: Shared["action"];
  readonly permissions: Shared["permissions"];
}): ReadonlyArray<AppBarMenuItem> {
  const { params, pr, stack, sheets, action, permissions } = props;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const agent = usePullRequestAgentActions(params, pr);
  const tests = useHideTestFilesPreference();
  const canRequest = useCanRequestReviewers(params, pr);
  const canLabel = useAtomValue(
    composerPullRequests.setLabels.permissionAtom(EnvironmentId.make(params.environmentId)),
  );
  if (!pr) return [];
  const terminology = sourceControlClients.get(pr.provider).changeRequest;
  const term = changeRequestTermKind(terminology);
  const editsLabels =
    permissions.connected &&
    canLabel &&
    pr.capabilities.labels === true &&
    pr.viewerPermissions.labels !== false;
  const item = (id: string, title: string, icon: string, onPress: () => void) => ({
    id,
    title,
    icon,
    onPress,
  });
  return [
    ...(agent.canAsk || agent.threads.length > 0
      ? [item("ask", gt`Ask a bot`, "bubble.left.and.bubble.right", () => sheets.show("ask"))]
      : []),
    ...(canRequest
      ? [
          item("reviewers", gt`Choose who reviews`, "person.badge.plus", () =>
            navigation.navigate("PullRequestReviewers", params),
          ),
        ]
      : []),
    ...(action.available("update-branch")
      ? [
          item(
            "update-branch",
            gt`Update from ${{ branch: pr.baseBranch }}`,
            PR_ACTION_ICONS["update-branch"],
            () => sheets.show("branch"),
          ),
        ]
      : []),
    ...(stack.stack
      ? [item("stack", gt`See the stack`, PullRequestGlyph.stack, () => sheets.show("stack"))]
      : []),
    {
      ...item("hide-tests", gt`Hide test files`, "flask", tests.toggle),
      selected: tests.hideTestFiles,
    },
    ...(editsLabels
      ? [
          item("labels", gt`Edit labels`, "tag", () =>
            navigation.navigate("PullRequestLabels", params),
          ),
        ]
      : []),
    {
      id: "branches",
      title: gt`Copy a branch name`,
      icon: "arrow.branch",
      items: [
        item(
          "copy-head",
          pr.headBranch,
          "doc.on.doc",
          () => void Clipboard.setStringAsync(pr.headBranch),
        ),
        item(
          "copy-base",
          pr.baseBranch,
          "doc.on.doc",
          () => void Clipboard.setStringAsync(pr.baseBranch),
        ),
      ],
    },
    ...(action.available("draft")
      ? [
          item(
            "draft",
            pullRequestActionLabel("draft", terminology, m),
            PR_ACTION_ICONS.draft,
            () => void action.perform("draft"),
          ),
        ]
      : []),
    ...(action.available("revert")
      ? [
          item(
            "revert",
            pullRequestActionLabel("revert", terminology, m),
            PR_ACTION_ICONS.revert,
            () =>
              action.confirm(
                "revert",
                pullRequestActionLabel("revert", terminology, m),
                gt`Open a new ${select(
                  { term },
                  {
                    mr: "merge request",
                    cr: "change request",
                    other: "pull request",
                  },
                )} that reverses these changes?`,
              ),
          ),
        ]
      : []),
  ];
}

function PullRequestRows(props: {
  readonly params: PullRequestParams;
  readonly pr: PullRequestDetail;
  readonly description: Shared["description"];
  readonly activity: PullRequestActivity | null;
  readonly activityError: string | null;
  readonly sheets: Sheets;
}) {
  const { params, pr, description, activity, sheets } = props;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const guidesEnabled = useReviewGuidesEnabled(params);
  const [expanded, setExpanded] = useState(false);
  const remarks = openRemarks(activity);
  const checks = pullRequestChecksSummary(pr, m);
  const reviews = pullRequestReviewSummary(pr, activity, m);
  const conflicting = pr.state === "open" && pr.mergeability === "conflicting";
  const behind = pr.state === "open" && pr.baseComparison === "behind";
  const hidden = remarks.length - SHOWN_REMARKS;
  // Where the page was opened from may know how many there are: their rows keep their place.
  const known = params.initialSummary;
  const awaited = known && "unresolvedReviewThreads" in known ? known.unresolvedReviewThreads : 0;
  const waited =
    activity === null && props.activityError === null
      ? Array.from({ length: Math.min(awaited ?? 0, SHOWN_REMARKS) }, (_, index) => index)
      : [];
  return (
    <>
      <View style={{ paddingHorizontal: ND.gutter, paddingBottom: 14 }}>
        <PullRequestDescription
          bare
          markdown={description.body}
          onTaskListChange={description.toggleTask}
          collapse={{
            expanded,
            onExpandedChange: setExpanded,
            onCollapse: () => undefined,
          }}
          footer={<PullRequestReactions params={params} />}
        />
      </View>
      {waited.map((key) => (
        <WaitedRemark key={key} />
      ))}
      {remarks.slice(0, SHOWN_REMARKS).map((remark) => {
        const author = remark.comments[0]?.author ?? null;
        return (
          <NdRow
            key={remark.id}
            leading={<WhoFace linked={undefined} actor={author} size={ND.rowFace} />}
            title={gt`A remark from ${{ name: author?.login ?? gt`Unknown author` }}`}
            subtitle={
              <NdText size="secondary" className="mt-px text-nd-muted" numberOfLines={2}>
                {remarkLine(remark.comments[0]?.body ?? "")}
              </NdText>
            }
            chevron
            onPress={() =>
              navigation.navigate("PullRequestDiscussion", { ...params, discussionId: remark.id })
            }
          />
        );
      })}
      {hidden > 0 ? (
        <NdRow
          icon="text.bubble"
          title={gt`${plural(
            { count: hidden },
            {
              one: part`${{ count: hidden }} more remark`,
              other: part`${{ count: hidden }} more remarks`,
            },
          )}`}
          chevron
          onPress={() => navigation.navigate("PullRequestTimeline", params)}
        />
      ) : null}
      {props.activityError !== null && activity === null ? (
        <NdRow
          icon="exclamationmark.circle"
          iconColorClassName="accent-nd-negative"
          title={gt`The remarks could not be read.`}
          subtitle={props.activityError}
        />
      ) : null}
      {reviews.reviews.length > 0 || pr.reviewers.length > 0 ? (
        <NdRow
          icon={reviews.icon}
          iconColorClassName={statusTint(reviews.tint)}
          title={reviews.title}
          chevron
          onPress={() => sheets.show("reviewers")}
        />
      ) : null}
      {conflicting || behind ? (
        <NdRow
          icon="arrow.branch"
          iconColorClassName={conflicting ? "accent-nd-negative" : "accent-nd-muted"}
          title={
            conflicting
              ? gt`Conflicts with ${{ branch: pr.baseBranch }}`
              : gt`Behind ${{ branch: pr.baseBranch }}`
          }
          chevron
          onPress={() => sheets.show("branch")}
        />
      ) : null}
      <NdRow
        icon="file.diff"
        title={gt`${plural(
          { count: pr.changedFiles },
          {
            one: part`${{ count: pr.changedFiles }} file`,
            other: part`${{ count: pr.changedFiles }} files`,
          },
        )}`}
        trailing={<LineCounts additions={pr.additions} deletions={pr.deletions} />}
        chevron
        onPress={() => navigation.navigate("PullRequestFiles", { ...params, opensPage: true })}
      />
      <NdRow
        icon={checks.icon}
        iconColorClassName={statusTint(checks.tint)}
        title={checks.title}
        chevron
        onPress={() => sheets.show("checks")}
      />
      {guidesEnabled ? (
        <NdRow
          icon="compass"
          title={gt`Where to start`}
          chevron
          onPress={() => navigation.navigate("PullRequestGuide", params)}
        />
      ) : null}
      <NdRow
        icon="clock"
        title={gt`Timeline`}
        chevron
        onPress={() => navigation.navigate("PullRequestTimeline", params)}
      />
      {pr.labels.length > 0 ? (
        <NdRow
          icon="tag"
          title={gt`Labels`}
          trailing={pr.labels.map((label) => label.name).join(", ")}
        />
      ) : null}
      <View style={{ paddingHorizontal: ND.gutter, paddingTop: 12 }}>
        <WorkflowRunsAbout
          environmentId={EnvironmentId.make(params.environmentId)}
          item={{
            subject: pr.url,
            pullRequest: {
              projectId: ProjectId.make(params.projectId),
              repository: params.repository,
              number: params.number,
              host: params.host ?? (URL.canParse(pr.url) ? new URL(pr.url).hostname : undefined),
            },
          }}
        />
      </View>
    </>
  );
}

/** The place of a remark that is still loading. */
function WaitedRemark() {
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      className="flex-row items-center"
      style={{ minHeight: ND.tallRow, gap: ND.rowGap, paddingHorizontal: ND.gutter }}
    >
      <View className="rounded-full bg-nd-fill" style={{ width: ND.rowFace, height: ND.rowFace }} />
      <View className="rounded-full bg-nd-fill" style={{ width: "55%", height: 12 }} />
    </View>
  );
}

function PullRequestSheets(props: {
  readonly params: PullRequestParams;
  readonly pr: PullRequestDetail;
  readonly stack: PullRequestStackState;
  readonly sheets: Sheets;
  readonly action: Shared["action"];
}) {
  const { params, pr, stack, sheets, action } = props;
  const m = useMessages();
  const navigation = useNavigation();
  const agent = usePullRequestAgentActions(params, pr);
  const activity = useEnvironmentQuery(composerPullRequests.activity(pullRequestTarget(params)));
  const canRequest = useCanRequestReviewers(params, pr);
  return (
    <>
      <ChecksSheet
        {...sheets.props("checks")}
        pr={pr}
        title={pullRequestChecksSummary(pr, m).title}
        agent={agent}
        action={action}
      />
      <ReviewersSheet
        {...sheets.props("reviewers")}
        pr={pr}
        activity={activity.data}
        onRequest={
          canRequest ? () => navigation.navigate("PullRequestReviewers", params) : undefined
        }
      />
      <BranchSheet {...sheets.props("branch")} pr={pr} agent={agent} action={action} />
      <StackSheet {...sheets.props("stack")} params={params} state={stack} />
      <AskSheet {...sheets.props("ask")} agent={agent} />
    </>
  );
}

/** Giving a review and merging, or the way forward of a draft or a closed pull request. */
function PullRequestFoot(props: {
  readonly params: PullRequestParams;
  readonly pr: PullRequestDetail;
  readonly stack: PullRequestStackState;
  readonly sheets: Sheets;
  readonly canReview: boolean;
  readonly activity: PullRequestActivity | null;
  readonly activityError: string | null;
}) {
  const { params, pr, stack, sheets, canReview } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const merge = usePullRequestMerge({ pr, params, stack });
  const { draft } = usePullRequestReviewDraft(params);
  const { status, stateAction } = merge;
  const drafts = draft.comments.length;
  const forward = status?.action;
  const waitingForHost = pr.state === "open" && pr.autoMergeEnabled === true && !forward;
  const mergeable = (merge.canMerge && status === null) || merge.canAutoMerge;
  const showsMerge = pr.state === "open" || forward !== undefined;
  // A merge the host or the rules refuse says why, above the button it turns off.
  const reason = pr.state === "open" && !forward && !mergeable && !merge.busy ? merge.reason : null;
  if (!canReview && !showsMerge) return null;
  return (
    <>
      <MergeSheet
        {...sheets.props("merge")}
        pr={pr}
        merge={merge}
        activity={props.activity}
        activityError={props.activityError}
      />
      {reason === null ? null : (
        <NdText
          size="note"
          className="bg-nd-canvas text-center text-nd-muted"
          style={{ paddingHorizontal: ND.gutter, paddingTop: 6 }}
        >
          {reason}
        </NdText>
      )}
      <NdPageActions>
        {canReview ? (
          <NdPill
            className="flex-1"
            label={drafts > 0 ? gt`My review · ${{ count: drafts }}` : gt`Give my review`}
            onPress={() =>
              navigation.navigate("PullRequestReview", {
                ...params,
                mode: "review",
                reviewedHeadSha: pr.headSha,
              })
            }
          />
        ) : null}
        {showsMerge ? (
          <NdPill
            className="flex-1"
            strong
            busy={merge.busy || stateAction.busy}
            disabled={forward ? false : !mergeable}
            label={
              merge.busy || stateAction.busy
                ? gt`Working…`
                : forward || waitingForHost
                  ? (status?.label ?? "")
                  : gt({ context: "verb, button that merges a pull request" })`Merge`
            }
            onPress={() => (forward ? void stateAction.perform(forward) : sheets.show("merge"))}
          />
        ) : null}
      </NdPageActions>
    </>
  );
}
