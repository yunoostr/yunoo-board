import { pullRequestCommentPreview } from "./pullRequestMarkdown.logic";
import { parsePullRequestAnchor } from "@yunoo/shared/pullRequestAnchor";
import { holdLinkedNodeInView, holdScrollTop } from "./holdLinkedNodeInView";
import { useAtomValue } from "@effect/atom-react";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  type EnvironmentId,
  type PullRequestCheck,
  type PullRequestComment,
  type PullRequestDetailView,
  type PullRequestRef,
  type PullRequestConversationThread,
  type ScopedThreadRef,
  pullRequestConversationThreads,
} from "@yunoo/contracts";
import { ArrowDownUpIcon, HammerIcon, ListFilterIcon, MessageSquarePlusIcon } from "~/icons";
import * as Schema from "effect/Schema";
import { msg, T, useGT, useMessages, Var, plural, part, select, type Msg } from "gt-react";
import {
  memo,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type UIEvent,
} from "react";

import { m, type MessageResolver } from "~/i18n/messages";

import { pullRequestEnvironment } from "~/state/pullRequests";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { LRUCache } from "~/lib/lruCache";
import { useOpenLink } from "~/browser/useOpenLink";
import { RelativeTime } from "~/components/RelativeTime";
import { useClientSettings } from "~/hooks/useSettings";
import { formatFullTimestamp } from "~/timestampFormat";

import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import { RemarkCard, RemarkPlace, RemarkState } from "../new-design/review/RemarkCard";
import { ReviewChecks } from "../new-design/review/ReviewChecks";
import { RemarkActions } from "../new-design/review/ReviewComment";
import {
  Reviewers,
  ReviewLabels,
  ReviewSummary,
  ReviewTickets,
} from "../new-design/review/ReviewSummary";
import { TicketSection } from "../new-design/ticket/TicketLayout";
import { Button } from "../ui/button";
import { PullRequestEditButton } from "./PullRequestEditButton";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuTrigger,
} from "../ui/menu";
import { toastManager } from "../ui/toast";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  PullRequestActorLabel,
  PullRequestCheckStatusIcon,
  pullRequestCheckStatusLabel,
  pullRequestChecksStatePresentation,
  summarizePullRequestChecks,
  PullRequestReviewOutcomeBadge,
} from "./pullRequestPresentation";
import { pullRequestChecksState } from "./pullRequestStates";
import { PullRequestLabelPicker } from "./PullRequestLabelPicker";
import { PullRequestReviewerPicker } from "./PullRequestReviewerPicker";
import { PullRequestActivityUnavailableState } from "./PullRequestActivityUnavailableState";
import {
  filterPullRequestConversationItems,
  isPullRequestCommentFinished,
  latestPullRequestReviewOutcomes,
  orderPullRequestComments,
  pagePullRequestConversationItems,
  pullRequestConversationItemComments,
  pullRequestConversationItems,
  pullRequestFindingKey,
  pullRequestReviewOutcome,
  readableFailure,
  visibleBody,
  type PullRequestChatSubject,
  type PullRequestConversationItem,
  type PullRequestFinding,
} from "./pullRequestDetail.logic";
import {
  canEditPullRequestChangeRequest,
  canEditPullRequestComment,
  descriptionDraftInForce,
  settleDescriptionSave,
  startDescriptionSave,
  type DescriptionDraft,
} from "@yunoo/client-runtime/pull-request-editing";
import { setMarkdownTaskChecked } from "@yunoo/shared/markdownTaskEdits";
import { PullRequestMarkdown } from "./PullRequestMarkdown";
import { PullRequestCommentBody } from "./PullRequestCommentBody";
import { PullRequestMoreReplies } from "./PullRequestMoreReplies";
import { PullRequestMarkdownEditor } from "./PullRequestMarkdownEditor";
import {
  type PullRequestCompletionScope,
  pullRequestCompletionScope,
} from "./PullRequestMarkdownTextarea";
import { PullRequestReactionBar } from "./PullRequestReactions";
import { canReactPullRequestComment } from "@yunoo/client-runtime/pull-request-reactions";
import { PullRequestResolveThreadButton } from "./PullRequestResolveThreadButton";
import { PullRequestConversationGhost } from "./PullRequestGhosts";

import { changeRequestTermKind } from "./changeRequestTerm";
import { WorkflowRunsAbout } from "../workflows/WorkflowRunsAbout";

function reviewerKey(login: string): string {
  return login.toLowerCase();
}

function CommentIdentity({
  comment,
  detail,
  threadRef,
}: {
  comment: PullRequestComment;
  detail: PullRequestDetailView;
  threadRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const openLink = useOpenLink(threadRef);
  const url = comment.url;
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const actor = comment.author;
  const profileUrl = actor
    ? sourceControlClients.get(detail.provider).authorProfileUrl(actor, detail.url)
    : null;
  return (
    <h2 className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
      <PullRequestActorLabel
        actor={actor}
        profileUrl={profileUrl}
        threadRef={threadRef}
        className="max-w-full"
      />
      <SharedTooltipTrigger
        render={
          url ? (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-muted-foreground hover:text-foreground hover:underline"
              onClick={(event) => {
                event.preventDefault();
                void openLink(url, { event }).catch(console.error);
              }}
            />
          ) : (
            <span className="text-muted-foreground" />
          )
        }
        label={
          <>
            {formatFullTimestamp(comment.createdAt, timestampFormat)}
            {url ? ` · ${gt`Open comment on host`}` : ""}
          </>
        }
      >
        <time dateTime={comment.createdAt}>
          <RelativeTime timestamp={comment.createdAt} />
        </time>
      </SharedTooltipTrigger>
    </h2>
  );
}

const REVIEW_STATE_LABELS: Partial<Record<string, string | Msg>> = {
  commented: msg({ context: "review state" })`Commented`,
  pending: msg({ context: "review state" })`Pending`,
};

function reviewStateLabel(state: string, resolve: MessageResolver): string {
  const known = REVIEW_STATE_LABELS[state.trim().toLowerCase()];
  if (known) return resolve(known);
  const words = state.toLowerCase().replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

interface CommentEditing {
  readonly viewKey: string;
  readonly cwd: string;
  readonly environmentId: EnvironmentId;
  readonly completionScope: PullRequestCompletionScope | null;
  readonly threadRef: ScopedThreadRef | null;
  readonly canEdit: (comment: PullRequestComment) => boolean;
  readonly editingId: string | null;
  readonly saving: boolean;
  readonly onEdit: (comment: PullRequestComment | null) => void;
  readonly onSave: (comment: PullRequestComment, body: string) => void;
}

function CommentBody({
  comment,
  editing,
}: {
  comment: PullRequestComment;
  editing: CommentEditing;
}) {
  const gt = useGT();
  if (editing.editingId === comment.id) {
    return (
      <PullRequestMarkdownEditor
        value={comment.body}
        cwd={editing.cwd}
        environmentId={editing.environmentId}
        completionScope={editing.completionScope}
        threadRef={editing.threadRef}
        label={gt`Edit comment`}
        saving={editing.saving}
        onSave={(body) => editing.onSave(comment, body)}
        onCancel={() => editing.onEdit(null)}
      />
    );
  }
  return (
    <div className="flex items-start gap-1">
      <PullRequestCommentBody
        key={comment.id}
        expandedKey={`${editing.viewKey}:${comment.id}`}
        className="min-w-0 flex-1"
        text={comment.body}
        cwd={editing.cwd}
        environmentId={editing.environmentId}
        threadRef={editing.threadRef}
      />
      {editing.canEdit(comment) ? (
        <PullRequestEditButton
          aria-label={gt`Edit comment`}
          onClick={() => editing.onEdit(comment)}
        />
      ) : null}
    </div>
  );
}

/**
 * What Add to chat hands over for a remark: a remark on a line goes as its whole conversation,
 * the way fixing one does. Null when there are no words in it to talk about.
 */
function chatSubject(
  comment: PullRequestComment,
  thread: PullRequestConversationThread | undefined,
): PullRequestChatSubject | null {
  // An overview thread has no line to attach, so it goes as its opening remark, as fixing it does.
  if (thread !== undefined && thread.path !== null) {
    return thread.comments.some((entry) => visibleBody(entry.body) !== null)
      ? { kind: "thread", thread }
      : null;
  }
  return visibleBody(comment.body) === null ? null : { kind: "comment", comment };
}

/** A settled remark: folded, and as it was left when the tab comes back. */
function SettledRemark({
  openKey,
  preview,
  ...props
}: Omit<ComponentProps<typeof RemarkCard>, "fold"> & {
  openKey: string;
  preview: string | null;
}) {
  const [open, setOpen] = useState(() => openConversations.get(openKey) ?? false);
  return (
    <RemarkCard
      {...props}
      fold={{
        open,
        preview,
        onOpenChange: (next) => {
          openConversations.set(openKey, next, 8 + openKey.length * 2);
          setOpen(next);
        },
      }}
    />
  );
}

/** The checks. The ones that failed show without asking. */
function FramedChecks({
  openKey,
  revealCount,
  checks,
  stale,
  onRefresh,
  renderCheck,
}: {
  openKey: string;
  revealCount: number;
  checks: ReadonlyArray<PullRequestCheck>;
  stale: boolean;
  onRefresh: () => void;
  renderCheck: (check: PullRequestCheck, index: number) => ReactNode;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const [open, setOpen] = useKeptOpen({ openKey, defaultOpen: false, revealCount });
  const state = pullRequestChecksState(checks);
  const presentation = state === null ? null : pullRequestChecksStatePresentation(state, resolve);
  const passed = checks.filter((check) => check.status === "success").length;
  return (
    <ReviewChecks
      icon={
        presentation === null ? null : (
          <presentation.Icon aria-hidden className={cn("size-4", presentation.toneClassName)} />
        )
      }
      label={
        stale ? gt`Check details are out of date.` : summarizePullRequestChecks(checks, resolve)
      }
      summary={
        stale ? (
          <Button size="xs" variant="ghost" onClick={onRefresh}>
            <T context="verb, button">Refresh</T>
          </Button>
        ) : checks.length === 0 || passed < checks.length ? null : (
          // Any other label already counts them.
          gt({
            context: "checks that passed, of all",
          })`${{ passed }} of ${{ total: checks.length }}`
        )
      }
      count={stale ? 0 : checks.length}
      open={open !== false}
      onOpenChange={setOpen}
    >
      {stale
        ? null
        : checks.map((check, index) =>
            open !== false || check.status === "failure" || check.status === "cancelled" ? (
              // oxlint-disable-next-line react/no-array-index-key -- check names and URLs can repeat; these status rows have no local state
              <li key={`${index}:${check.name}`} className="px-1.5 py-0.5">
                {renderCheck(check, index)}
              </li>
            ) : null,
          )}
    </ReviewChecks>
  );
}

function AddToChatButton({ onClick }: { onClick: () => void }) {
  return (
    <Button size="xs" variant="ghost" className="shrink-0" onClick={onClick}>
      {/* Wrapped like Fix's label so both sit on the header's baseline. */}
      <span className="inline-flex items-baseline gap-1">
        <MessageSquarePlusIcon className="size-3 self-center" />
        <span>
          <T>Add to chat</T>
        </span>
      </span>
    </Button>
  );
}

// Right-panel tabs unmount when switched away, so an opened card outlives the component.
const openConversations = new LRUCache<boolean>(256, 64 * 1024);

// Right-panel tabs unmount when switched away, so section open state outlives the component.
const openSections = new LRUCache<boolean>(256, 64 * 1024);

/** Whether a part of the page is open: remembered, and opened by a link that names it. */
function useKeptOpen({
  openKey,
  defaultOpen,
  revealCount,
}: {
  openKey: string | undefined;
  defaultOpen: boolean;
  revealCount: number;
}) {
  // A reveal opens at once: the opening animation would move what was just scrolled to.
  const [open, setOpen] = useState<boolean | "revealed">(() =>
    openKey === undefined ? defaultOpen : (openSections.get(openKey) ?? defaultOpen),
  );
  const [seenRevealCount, setSeenRevealCount] = useState(0);
  if (revealCount !== seenRevealCount) {
    setSeenRevealCount(revealCount);
    if (revealCount > seenRevealCount) {
      if (openKey !== undefined) openSections.set(openKey, true, 8 + openKey.length * 2);
      setOpen("revealed");
    }
  }
  const keepOpen = (next: boolean) => {
    if (openKey !== undefined) openSections.set(openKey, next, 8 + openKey.length * 2);
    setOpen(next);
  };
  return [open, keepOpen] as const;
}

const COMMENT_PAGE = 10;

interface SummaryView {
  readonly order: "newest" | "oldest";
  readonly shown: number;
  readonly scrollTop: number;
}
// Session-only: switching right-panel tabs unmounts the Summary, which comes back as it was left.
const summaryViewByScopeKey = new Map<string, SummaryView>();

const COMMENT_FILTER_STORAGE_KEY = "yunoo:pull-request-comment-filter:v1";
const CommentFilterSchema = Schema.Struct({ bots: Schema.Boolean, resolved: Schema.Boolean });
const DEFAULT_COMMENT_FILTER: typeof CommentFilterSchema.Type = { bots: false, resolved: false };

// Memoized: it renders every comment, and the panel re-renders on each query state change.
export const PullRequestSummaryTab = memo(function PullRequestSummaryTab({
  revealUrl,
  onRevealSettled,
  environmentId,
  threadRef,
  reference,
  detail,
  observedAt,
  activityPending,
  checksStale = false,
  activityError,
  pendingFinding,
  fixFindingLabel: requestedFixFindingLabel,
  fixCheckLabel: requestedFixCheckLabel,
  onFixFinding,
  onAddToChat,
  onRefresh,
  onRefreshChecks = onRefresh,
  onOpenFile,
  reviewersOpen,
  onReviewersOpenChange,
}: {
  /** Set together when the panel's menu opens the reviewers too. */
  reviewersOpen?: boolean | undefined;
  onReviewersOpenChange?: ((open: boolean) => void) | undefined;
  /** A clicked link to scroll to, until onRevealSettled reports it shown. */
  revealUrl?: string | undefined;
  onRevealSettled?: ((revealUrl: string) => void) | undefined;
  environmentId: EnvironmentId;
  threadRef: ScopedThreadRef | null;
  reference: PullRequestRef;
  detail: PullRequestDetailView;
  /** When the detail was last read; the detail itself keeps its older stamp across refreshes. */
  observedAt: number | undefined;
  activityPending: boolean;
  checksStale?: boolean;
  activityError: string | null;
  pendingFinding?: string | null;
  fixFindingLabel?: string;
  fixCheckLabel?: string;
  onFixFinding?: (finding: PullRequestFinding) => void;
  /** Absent where there is no composer beside the panel to add a remark to. */
  onAddToChat?: (subject: PullRequestChatSubject) => void;
  onRefresh: () => void;
  onRefreshChecks?: () => void;
  /** Shows a file among the changes. */
  onOpenFile?: ((path: string) => void) | undefined;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const fixFindingLabel = requestedFixFindingLabel ?? gt`Fix in a thread`;
  const fixCheckLabel =
    requestedFixCheckLabel ?? gt({ context: "verb, fix a review finding" })`Fix`;
  const terminology = sourceControlClients.get(detail.provider).changeRequest;
  const viewKey = `${environmentId}:${detail.url}`;
  const rememberView = (patch: Partial<SummaryView>) => {
    const view = summaryViewByScopeKey.get(viewKey) ?? {
      order: "newest",
      shown: COMMENT_PAGE,
      scrollTop: 0,
    };
    summaryViewByScopeKey.set(viewKey, { ...view, ...patch });
  };
  const [shown, setShownState] = useState(() => ({
    url: detail.url,
    count: summaryViewByScopeKey.get(viewKey)?.shown ?? COMMENT_PAGE,
  }));
  const setShown = (next: { url: string; count: number }) => {
    setShownState(next);
    rememberView({ shown: next.count });
  };
  const shownConversations = shown.url === detail.url ? shown.count : COMMENT_PAGE;
  const [commentFilter, setCommentFilter] = useLocalStorage(
    COMMENT_FILTER_STORAGE_KEY,
    DEFAULT_COMMENT_FILTER,
    CommentFilterSchema,
  );
  const items = pullRequestConversationItems(
    detail.comments,
    pullRequestConversationThreads(detail),
  );
  const filteredItems = filterPullRequestConversationItems(items, commentFilter);
  const commentCount = items.reduce(
    (count, item) => count + pullRequestConversationItemComments(item).length,
    0,
  );
  const filteredOutCount =
    commentCount -
    filteredItems.reduce(
      (count, item) => count + pullRequestConversationItemComments(item).length,
      0,
    );
  const { shown: recentItems, hidden: hiddenConversationCount } = pagePullRequestConversationItems(
    filteredItems,
    shownConversations,
  );
  const [commentOrder, setCommentOrder] = useState(
    () => summaryViewByScopeKey.get(viewKey)?.order ?? "newest",
  );
  const visibleItems = orderPullRequestComments(recentItems, commentOrder);
  const showOldestCommentsButton =
    hiddenConversationCount > 0 ? (
      <Button
        size="sm"
        variant="outline"
        className="w-full"
        onClick={() => setShown({ url: detail.url, count: shownConversations + COMMENT_PAGE })}
      >
        {gt`${plural(
          { count: hiddenConversationCount },
          {
            one: part`Show ${{ shown: Math.min(hiddenConversationCount, COMMENT_PAGE) }} older conversation (${{ count: hiddenConversationCount }} hidden)`,
            other: part`Show ${{ shown: Math.min(hiddenConversationCount, COMMENT_PAGE) }} older conversations (${{ count: hiddenConversationCount }} hidden)`,
          },
        )}`}
      </Button>
    ) : null;
  // Verdicts outside the visible comment window still count.
  const reviewOutcomes = latestPullRequestReviewOutcomes(detail.comments, detail.commits);
  // Host login casing varies; normalize to preserve verdicts and deduplicate reviewers.
  const outcomeByLogin = new Map(
    reviewOutcomes.flatMap((entry) =>
      entry.actor ? [[reviewerKey(entry.actor.login), entry] as const] : [],
    ),
  );
  // Hosts remove reviewed actors from requests; include submitted verdicts.
  const reviewerEntries = [
    ...detail.reviewers.map((actor) => ({
      key: actor.login,
      actor,
      outcome: outcomeByLogin.get(reviewerKey(actor.login))?.outcome ?? null,
      stale: outcomeByLogin.get(reviewerKey(actor.login))?.stale ?? false,
    })),
    ...reviewOutcomes
      .filter(
        (entry) =>
          !detail.reviewers.some(
            (actor) =>
              entry.actor !== null && reviewerKey(actor.login) === reviewerKey(entry.actor.login),
          ),
      )
      .map((entry) => ({
        key: entry.key,
        actor: entry.actor,
        outcome: entry.outcome,
        stale: entry.stale,
      })),
  ];

  const openLink = useOpenLink(threadRef);
  const openCheck = (url: string) => {
    void openLink(url).catch((error: unknown) => {
      console.error(error);
      toastManager.add({ type: "error", title: m(msg("Unable to open check details")) });
    });
  };

  const update = useAtomCommand(pullRequestEnvironment.update, { reportFailure: false });
  const setLabels = useAtomCommand(pullRequestEnvironment.setLabels, { reportFailure: false });
  const updateComment = useAtomCommand(pullRequestEnvironment.updateComment, {
    reportFailure: false,
  });
  const canUpdate = useAtomValue(pullRequestEnvironment.update.permissionAtom(environmentId));
  const canEditDescription = canUpdate && canEditPullRequestChangeRequest(detail);
  // The editor keeps the body it opened from, so a failed save cannot reset what was typed.
  const [bodyScope, setBodyScope] = useState<{
    readonly url: string;
    readonly body: string;
  } | null>(null);
  const [descriptionDraft, setDescriptionDraft] = useState<DescriptionDraft | null>(null);
  const descriptionDraftKept = descriptionDraftInForce(descriptionDraft, detail.url, observedAt);
  if (descriptionDraftKept !== descriptionDraft) setDescriptionDraft(descriptionDraftKept);
  const description = descriptionDraftKept?.body ?? detail.body;
  const descriptionSaving = (descriptionDraftKept?.saves ?? 0) > 0;
  const descriptionSavesRunning = useRef(0);
  // Hosts can reuse comment ids across pull requests.
  const [commentScope, setCommentScope] = useState<{
    readonly pullRequest: string;
    readonly commentId: string;
  } | null>(null);
  const [commentSaving, setCommentSaving] = useState(false);
  const editingCommentId = commentScope?.pullRequest === detail.url ? commentScope.commentId : null;

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const location = parsePullRequestAnchor(revealUrl);
  const nextChecksReveal = location?.kind === "checks" ? 1 : 0;
  const nextDescriptionReveal = location?.kind === "summary" && location.anchor !== "top" ? 1 : 0;
  const [reveals, setReveals] = useState(() => ({
    viewKey,
    seenRevealUrl: revealUrl,
    checks: nextChecksReveal,
    description: nextDescriptionReveal,
  }));
  const currentReveals =
    reveals.viewKey !== viewKey
      ? {
          viewKey,
          seenRevealUrl: revealUrl,
          checks: nextChecksReveal,
          description: nextDescriptionReveal,
        }
      : reveals.seenRevealUrl !== revealUrl
        ? {
            viewKey,
            seenRevealUrl: revealUrl,
            checks: reveals.checks + nextChecksReveal,
            description: reveals.description + nextDescriptionReveal,
          }
        : reveals;
  if (currentReveals !== reveals) setReveals(currentReveals);
  const checksReveals = currentReveals.checks;
  const descriptionReveals = currentReveals.description;
  const stopHolding = useRef<(() => void) | null>(null);
  // A restore clamped by content still loading must not overwrite the saved position.
  const restoringScroll = useRef(false);
  const revealSummary = useEffectEvent(() => {
    const root = scrollRef.current;
    if (revealUrl === undefined || !root) return;
    let target: HTMLElement | null | undefined;
    if (location?.kind === "checks") {
      target = root.querySelector<HTMLElement>('[data-pull-request-summary-section="checks"]');
    } else if (location?.kind === "summary") {
      if (location.anchor === "top") {
        stopHolding.current?.();
        root.scrollTop = 0;
        return onRevealSettled?.(revealUrl);
      }
      target = /^issue-\d+$/.test(location.anchor)
        ? root.querySelector<HTMLElement>("[data-pr-description]")
        : [...root.querySelectorAll<HTMLElement>("[id]")].find(
            (node) => node.id === location.anchor || node.id === `user-content-${location.anchor}`,
          );
    }
    // A heading may still be rendering; the link stays pending until it appears.
    if (!target) return;
    stopHolding.current?.();
    const heading = target.hasAttribute("data-pull-request-summary-section")
      ? null
      : target.closest("[data-pull-request-summary-section]")?.firstElementChild;
    stopHolding.current = holdLinkedNodeInView(
      target,
      root,
      () => (heading?.getBoundingClientRect().height ?? 0) + (heading ? 8 : 0),
    );
    onRevealSettled?.(revealUrl);
  });
  const editingDescription = bodyScope?.url === detail.url;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- scrolls to a linked section, description or heading once it renders
  useEffect(() => {
    revealSummary();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- retries once the description markdown renders, including after its editor closes
  }, [revealUrl, description, checksReveals, descriptionReveals, editingDescription]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- puts a remounted Summary back at the scroll position it left, before paint
  useLayoutEffect(() => {
    const scrollTop = summaryViewByScopeKey.get(viewKey)?.scrollTop ?? 0;
    if (!scrollRef.current || scrollTop === 0) return;
    restoringScroll.current = true;
    stopHolding.current = holdScrollTop(scrollRef.current, scrollTop, () => {
      restoringScroll.current = false;
    });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- restores once per mount
  }, []);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the hold observes DOM outside React and must end with the tab
  useEffect(() => () => stopHolding.current?.(), []);
  // Checkbox ticks and the editor share one draft, so each starts from the other's latest body.
  const saveDescription = async (body: string) => {
    const key = detail.url;
    // The shown detail keeps its older stamp across refreshes; the draft must use the live one.
    setDescriptionDraft((draft) =>
      startDescriptionSave(draft, { url: detail.url, observedAt }, body),
    );
    descriptionSavesRunning.current += 1;
    const result = await update({ environmentId, input: { ...reference, body } });
    descriptionSavesRunning.current -= 1;
    const saved = result._tag === "Success";
    setDescriptionDraft((draft) => settleDescriptionSave(draft, key, saved));
    if (!saved) {
      toastManager.add({ type: "error", title: m(msg("Could not save the description")) });
    }
    if (descriptionSavesRunning.current === 0) onRefresh();
    return saved;
  };
  const saveBody = async (body: string) => {
    if (descriptionSaving) return;
    if (await saveDescription(body)) setBodyScope(null);
  };
  const toggleTask = ({ markerOffset, checked }: { markerOffset: number; checked: boolean }) => {
    const body = setMarkdownTaskChecked(description, markerOffset, checked);
    if (body !== description) void saveDescription(body);
  };

  const completionScope = pullRequestCompletionScope(detail, environmentId, reference);
  const commentEditing: CommentEditing = {
    viewKey,
    cwd: detail.workspaceRoot,
    environmentId,
    completionScope,
    threadRef,
    canEdit: (comment) => canEditPullRequestComment(detail, comment),
    editingId: editingCommentId,
    saving: commentSaving,
    onEdit: (comment) =>
      setCommentScope(comment === null ? null : { pullRequest: detail.url, commentId: comment.id }),
    onSave: async (comment, body) => {
      if (commentSaving || comment.kind === "review") return;
      setCommentSaving(true);
      const result = await updateComment({
        environmentId,
        input: { ...reference, commentId: comment.id, kind: comment.kind, body },
      });
      setCommentSaving(false);
      if (result._tag === "Failure") {
        toastManager.add({ type: "error", title: m(msg("Could not save the comment")) });
        return;
      }
      setCommentScope(null);
      onRefresh();
    },
  };

  const reactionBarFor = (comment: PullRequestComment) => (
    <PullRequestReactionBar
      className="ml-auto justify-end"
      reactions={comment.reactions ?? []}
      canReact={canReactPullRequestComment(detail, comment)}
      subjectId={comment.id}
      environmentId={environmentId}
      reference={reference}
      onRefresh={onRefresh}
    />
  );

  const resolveButtonFor = (thread: PullRequestConversationThread | undefined) =>
    thread === undefined ? null : (
      <PullRequestResolveThreadButton
        environmentId={environmentId}
        reference={reference}
        detail={detail}
        thread={thread}
        onRefresh={onRefresh}
      />
    );

  const canReply = detail.capabilities.review.reply && detail.viewerPermissions.comment;
  /** A remark's card. A conversation is one card, with its replies inside. */
  const renderRemark = ({
    comment,
    thread,
    reply,
    body,
    finding,
    chat,
    item,
  }: {
    comment: PullRequestComment;
    thread: PullRequestConversationThread | undefined;
    reply: boolean;
    body: string | null;
    finding: PullRequestFinding | null;
    chat: PullRequestChatSubject | null;
    item: PullRequestConversationItem | undefined;
  }) => {
    const who = <CommentIdentity comment={comment} detail={detail} threadRef={threadRef} />;
    const text =
      body === null && !canEditPullRequestComment(detail, comment) ? null : (
        <CommentBody comment={comment} editing={commentEditing} />
      );
    if (reply) {
      return (
        <div key={`${detail.url}:${comment.id}`} className="group flex min-w-0 flex-col gap-1.5">
          {who}
          {text}
          <div className="flex empty:hidden">{reactionBarFor(comment)}</div>
        </div>
      );
    }
    const finished = isPullRequestCommentFinished(comment, thread);
    const outcome = pullRequestReviewOutcome(comment.reviewState);
    const path = thread?.path ?? comment.path;
    const shared = {
      place: path ? (
        <RemarkPlace path={path} line={thread?.line ?? null} onOpen={onOpenFile} />
      ) : null,
      state: (
        <span className="flex shrink-0 items-center gap-2">
          {thread?.isOutdated ? (
            <RemarkState>
              <T context="review thread state">Outdated</T>
            </RemarkState>
          ) : null}
          {thread?.isResolved ? (
            <RemarkState>
              <T context="review thread state">Resolved</T>
            </RemarkState>
          ) : outcome !== null ? (
            <PullRequestReviewOutcomeBadge outcome={outcome} />
          ) : thread !== undefined ? (
            <RemarkState tone="waiting">
              <T context="a remark nobody settled yet">To settle</T>
            </RemarkState>
          ) : comment.reviewState ? (
            <RemarkState>{reviewStateLabel(comment.reviewState, resolve)}</RemarkState>
          ) : null}
        </span>
      ),
      who,
      children: text,
      replies:
        item?.kind === "thread" && (item.replies.length > 0 || item.hasMoreReplies) ? (
          <>
            {item.replies.map((entry) => renderCommentCard(entry, undefined, { reply: true }))}
            {item.hasMoreReplies ? (
              <PullRequestMoreReplies {...item} threadRef={threadRef} />
            ) : null}
          </>
        ) : null,
      actions: (
        <RemarkActions
          reply={
            canReply && thread !== undefined && thread.path !== null
              ? {
                  environmentId,
                  reference,
                  threadId: thread.id,
                  completionScope,
                  onSent: onRefresh,
                }
              : null
          }
        >
          {onFixFinding && finding && !finished ? (
            <Button
              size="xs"
              className="order-first"
              disabled={pendingFinding !== null && pendingFinding !== undefined}
              onClick={() => onFixFinding(finding)}
            >
              {pendingFinding === pullRequestFindingKey(finding)
                ? gt`Preparing...`
                : fixFindingLabel}
            </Button>
          ) : null}
          {resolveButtonFor(thread)}
          {onAddToChat && chat !== null ? (
            <AddToChatButton onClick={() => onAddToChat(chat)} />
          ) : null}
          {reactionBarFor(comment)}
        </RemarkActions>
      ),
    };
    const key = `${detail.url}:${item?.kind ?? "comment"}:${item?.id ?? comment.id}`;
    return finished ? (
      <SettledRemark
        key={key}
        openKey={`${viewKey}:${item?.kind ?? "comment"}:${item?.id ?? comment.id}`}
        preview={body === null ? null : pullRequestCommentPreview(body, detail.provider)}
        {...shared}
      />
    ) : (
      <RemarkCard key={key} {...shared} />
    );
  };

  const renderCommentCard = (
    comment: PullRequestComment,
    thread: PullRequestConversationThread | undefined,
    { reply = false, item }: { reply?: boolean; item?: PullRequestConversationItem } = {},
  ) => {
    const body = visibleBody(comment.body);
    const outcome = pullRequestReviewOutcome(comment.reviewState);
    const finding: PullRequestFinding | null =
      reply ||
      (comment.kind !== "review" && comment.kind !== "review-comment") ||
      outcome === "approved"
        ? null
        : thread === undefined || thread.path === null
          ? body === null
            ? null
            : { kind: "comment", comment }
          : { kind: "thread", thread };
    // A reply goes with its conversation, from the card that heads it.
    const chat = reply ? null : chatSubject(comment, thread);
    return renderRemark({ comment, thread, reply, body, finding, chat, item });
  };

  const renderItem = (item: PullRequestConversationItem) => {
    const comment = item.kind === "comment" ? item.comment : item.root;
    const thread = item.kind === "thread" ? item.thread : undefined;
    return renderCommentCard(comment, thread, { item });
  };

  const reviewerPicker =
    detail.capabilities.reviewers.request && detail.capabilities.reviewers.listCandidates ? (
      <PullRequestReviewerPicker
        searchable={detail.capabilities.reviewers.searchCandidates === true}
        environmentId={environmentId}
        reference={reference}
        allowed={detail.viewerPermissions.requestReviewers}
        openFromMenu={
          reviewersOpen !== undefined && onReviewersOpenChange !== undefined
            ? { open: reviewersOpen, onOpenChange: onReviewersOpenChange }
            : undefined
        }
      />
    ) : null;
  const labelPicker =
    detail.capabilities.labels === true ? (
      <PullRequestLabelPicker
        environmentId={environmentId}
        reference={reference}
        allowed={detail.viewerPermissions.labels !== false}
      />
    ) : null;
  const workflowRuns = (
    <WorkflowRunsAbout
      environmentId={environmentId}
      item={{
        subject: detail.url,
        pullRequest: {
          projectId: reference.projectId,
          repository: reference.repository,
          number: reference.number,
          host:
            reference.host ?? (URL.canParse(detail.url) ? new URL(detail.url).hostname : undefined),
        },
      }}
    />
  );
  const descriptionEditor = !editingDescription ? null : (
    <PullRequestMarkdownEditor
      allowEmpty
      value={bodyScope.body}
      cwd={detail.workspaceRoot}
      environmentId={environmentId}
      completionScope={completionScope}
      threadRef={threadRef}
      label={gt`${select(
        { term: changeRequestTermKind(terminology) },
        {
          mr: "Merge request",
          cr: "Change request",
          other: "Pull request",
        },
      )} description`}
      placeholder={gt`Describe this ${select(
        { term: changeRequestTermKind(terminology) },
        {
          mr: "merge request",
          cr: "change request",
          other: "pull request",
        },
      )}`}
      saving={descriptionSaving}
      onSave={(body) => void saveBody(body)}
      onCancel={() => setBodyScope(null)}
    />
  );
  const descriptionText = (
    <PullRequestMarkdown
      className="min-w-0 flex-1"
      text={description.trim().length > 0 ? description : gt`_No description provided._`}
      cwd={detail.workspaceRoot}
      environmentId={environmentId}
      threadRef={threadRef}
      onTaskListChange={canEditDescription ? toggleTask : undefined}
    />
  );
  const descriptionEditButton = canEditDescription ? (
    <PullRequestEditButton
      aria-label={gt`Edit description`}
      onClick={() => setBodyScope({ url: detail.url, body: description })}
    />
  ) : null;
  const renderCheck = (check: PullRequestCheck, index: number) => {
    const finding = { kind: "check", check } as const;
    const failing = check.status === "failure" || check.status === "cancelled";
    return (
      <div
        key={`${index}:${check.name}:${check.url ?? ""}`}
        className="group flex items-center gap-2 rounded-md pr-1 hover:bg-accent/60"
      >
        <button
          type="button"
          disabled={!check.url}
          data-link-href={check.url ?? undefined}
          onClick={() => check.url && openCheck(check.url)}
          className={cn(
            "flex min-w-0 flex-1 items-start gap-2 rounded-md px-2 py-2 text-left text-xs leading-5 [&>svg]:mt-0.5",
            check.url ? "cursor-pointer" : "cursor-default",
          )}
        >
          <PullRequestCheckStatusIcon status={check.status} />
          <span className="min-w-0 flex-1 wrap-anywhere">{check.name}</span>
          <span className="shrink-0 text-muted-foreground">
            {pullRequestCheckStatusLabel(check, resolve)}
          </span>
        </button>
        {onFixFinding && failing ? (
          <Button
            size="xs"
            variant="ghost"
            className="shrink-0"
            disabled={pendingFinding !== null && pendingFinding !== undefined}
            onClick={() => onFixFinding(finding)}
          >
            <HammerIcon className="size-3" />
            {pendingFinding === pullRequestFindingKey(finding) ? gt`Preparing...` : fixCheckLabel}
          </Button>
        ) : null}
      </div>
    );
  };
  const commentTools = (
    <div className="flex shrink-0 items-center gap-1">
      <Menu>
        <MenuTrigger
          render={<Button size="xs" variant="ghost-muted" />}
          aria-label={gt`Filter comments`}
        >
          <ListFilterIcon aria-hidden className="size-3" />
          {filteredOutCount > 0
            ? gt`${plural(
                { count: filteredOutCount },
                {
                  one: part`${{ count: filteredOutCount }} hidden`,
                  other: part`${{ count: filteredOutCount }} hidden`,
                },
              )}`
            : gt({ context: "noun, filter menu" })`Filter`}
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuGroup>
            <MenuGroupLabel>
              <T context="which comments to show">Show</T>
            </MenuGroupLabel>
            <MenuCheckboxItem
              checked={commentFilter.bots}
              closeOnClick={false}
              onCheckedChange={(bots) => setCommentFilter((value) => ({ ...value, bots }))}
            >
              <T>Bot comments</T>
            </MenuCheckboxItem>
            <MenuCheckboxItem
              checked={commentFilter.resolved}
              closeOnClick={false}
              onCheckedChange={(resolved) => setCommentFilter((value) => ({ ...value, resolved }))}
            >
              <T>Resolved or dismissed</T>
            </MenuCheckboxItem>
          </MenuGroup>
        </MenuPopup>
      </Menu>
      <Button
        size="xs"
        variant="ghost-muted"
        aria-label={
          commentOrder === "newest"
            ? gt`Show oldest comments first`
            : gt`Show newest comments first`
        }
        onClick={() => {
          const order = commentOrder === "newest" ? "oldest" : "newest";
          setCommentOrder(order);
          rememberView({ order });
        }}
      >
        <ArrowDownUpIcon aria-hidden className="size-3" />
        {commentOrder === "newest" ? gt`Newest first` : gt`Oldest first`}
      </Button>
    </div>
  );
  const comments = activityPending ? (
    <PullRequestConversationGhost terminology={terminology} />
  ) : activityError ? (
    <PullRequestActivityUnavailableState
      compact
      error={activityError}
      term={changeRequestTermKind(terminology)}
      onRetry={onRefresh}
    />
  ) : (
    <>
      {detail.commentsTruncated ? (
        <p className="mb-2 rounded-md border border-warning/30 bg-warning-surface px-2 py-1.5 text-xs">
          {gt`${plural(
            { count: commentCount },
            {
              one: part`This conversation is only partially loaded. ${{ count: commentCount }} comment is loaded; open it on the host to read the rest.`,
              other: part`This conversation is only partially loaded. ${{ count: commentCount }} comments are loaded; open it on the host to read the rest.`,
            },
          )}`}
        </p>
      ) : null}
      {items.length === 0 ? (
        <p className="py-2 text-xs text-muted-foreground">
          <T>No comments yet.</T>
        </p>
      ) : filteredItems.length === 0 ? (
        <p className="py-2 text-xs text-muted-foreground">
          {filteredOutCount === 1
            ? gt`The only comment is hidden by the filter.`
            : gt`${plural(
                { count: filteredOutCount },
                {
                  one: part`All ${{ count: filteredOutCount }} comments are hidden by the filter.`,
                  other: part`All ${{ count: filteredOutCount }} comments are hidden by the filter.`,
                },
              )}`}
        </p>
      ) : (
        <div className="space-y-3">
          {commentOrder === "oldest" ? showOldestCommentsButton : null}
          {visibleItems.map(renderItem)}
          {commentOrder === "newest" ? showOldestCommentsButton : null}
          {shownConversations > COMMENT_PAGE ? (
            <Button
              size="sm"
              variant="ghost"
              className="w-full"
              onClick={() => setShown({ url: detail.url, count: COMMENT_PAGE })}
            >
              <T>
                Show only <Var>{COMMENT_PAGE}</Var> recent conversations
              </T>
            </Button>
          ) : null}
        </div>
      )}
    </>
  );

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    if (!restoringScroll.current) rememberView({ scrollTop: event.currentTarget.scrollTop });
  };

  const removeLabel = async (name: string) => {
    const result = await setLabels({
      environmentId,
      input: { ...reference, labels: [name], applied: false },
    });
    if (result._tag === "Success") return;
    toastManager.add({
      type: "error",
      title: m(msg`Could not take ${{ names: name }} off`),
      description: readableFailure(
        squashAtomCommandFailure(result),
        m(msg("The host refused it. Check that you have triage access on this repository.")),
      ),
    });
  };
  const waitingRemarks = (login: string | undefined) =>
    login === undefined
      ? 0
      : items.filter(
          (item) =>
            item.kind === "thread" &&
            !item.thread.isResolved &&
            item.root.author !== null &&
            reviewerKey(item.root.author.login) === reviewerKey(login),
        ).length;
  return (
    <ReviewSummary
      scrollRef={scrollRef}
      onScroll={onScroll}
      aside={
        <>
          <Reviewers
            reviewers={reviewerEntries.map((entry) => ({
              ...entry,
              remarks: waitingRemarks(entry.actor?.login),
            }))}
            picker={reviewerPicker}
          />
          <ReviewTickets url={detail.url} />
          {detail.labels.length > 0 || detail.capabilities.labels === true ? (
            <ReviewLabels
              labels={detail.labels}
              picker={labelPicker}
              onRemove={
                detail.capabilities.labels === true && detail.viewerPermissions.labels !== false
                  ? (name) => void removeLabel(name)
                  : null
              }
            />
          ) : null}
          {workflowRuns}
        </>
      }
    >
      <TicketSection
        title={gt`What changes`}
        className="group"
        actions={editingDescription ? null : descriptionEditButton}
      >
        {editingDescription ? descriptionEditor : <div data-pr-description>{descriptionText}</div>}
      </TicketSection>
      <FramedChecks
        key={`checks:${detail.url}`}
        openKey={`${viewKey}:checks`}
        revealCount={checksReveals}
        checks={detail.checks}
        stale={checksStale}
        onRefresh={onRefreshChecks}
        renderCheck={renderCheck}
      />
      <TicketSection
        title={gt`Comments (${{ count: detail.commentCount }})`}
        actions={commentTools}
      >
        <div>{comments}</div>
      </TicketSection>
    </ReviewSummary>
  );
});
