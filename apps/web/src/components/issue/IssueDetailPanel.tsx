import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { issueWriteAccess } from "@yunoo/client-runtime/issue-presentation";
import { createIssueCommentPager } from "@yunoo/client-runtime/state/issues";
import {
  issueAssigneeHeld,
  issueAssigneeSearchView,
  issueAssigneesAfterPicks,
  issueLabelsAfterPicks,
  issuePicksAfterFailedWrite,
  issuePicksFor,
  issueWriteAfterPicks,
  noIssuePicks,
} from "@yunoo/client-runtime/issue-selection";
import { isSelected, toggleSelection } from "@yunoo/client-runtime/pull-request-selection";
import { executeAtomQuery, squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import type {
  EnvironmentId,
  IssueAssigneeCandidate,
  IssueComment,
  IssueDetail,
  IssueEvent,
  IssueEventReference,
  IssueLabelCandidate,
  IssueLinkedPullRequest,
  IssueListEntry,
  IssueReaction,
  IssueRef,
  PullRequestRef,
  ScopedThreadRef,
} from "@yunoo/contracts";
import { CheckIcon, PencilIcon, PlusIcon, UserPlusIcon } from "~/icons";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type UIEvent,
} from "react";
import { flushSync } from "react-dom";

import { preloadPullRequestDetailPanel } from "~/components/chat/rightPanelSurfacePreload";
import { m } from "~/i18n/messages";
import { issueEnvironment, refreshIssueLists } from "~/state/issues";
import { useProjects } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { useDebouncedValue } from "~/state/queries";
import { useOpenLink } from "~/browser/useOpenLink";
import { useAtomCommand } from "~/state/use-atom-command";

import { Button, InlineButton } from "../ui/button";
import { Input } from "../ui/input";
import { LRUCache } from "~/lib/lruCache";
import { TrackerTicket } from "../new-design/ticket/TrackerTicket";
import { holdScrollTop } from "../pullRequest/holdLinkedNodeInView";
import { toastManager } from "../ui/toast";
import { PullRequestCandidatePicker } from "../pullRequest/PullRequestCandidatePicker";
import { PullRequestCommentBody } from "../pullRequest/PullRequestCommentBody";
import { PullRequestEditButton } from "../pullRequest/PullRequestEditButton";
import {
  PullRequestMarkdown,
  PullRequestMarkdownPanelContext,
} from "../pullRequest/PullRequestMarkdown";
import { PullRequestMarkdownEditor } from "../pullRequest/PullRequestMarkdownEditor";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import { pullRequestLabelColor } from "../pullRequest/pullRequestList.logic";
import { PullRequestActorLabel } from "../pullRequest/pullRequestPresentation";
import { IssueCommentComposer } from "./IssueCommentComposer";
import { IssueDetailGhost } from "./IssueDetailGhost";
import { IssueThreadLinks } from "./IssueThreadLinks";
import { WorkflowRunsAbout } from "../workflows/WorkflowRunsAbout";
import { ReactionBar } from "../pullRequest/PullRequestReactions";
import { PullRequestsUnavailableState } from "../pullRequest/PullRequestsUnavailableState";

function IssueReactionBar({
  reactions,
  canReact,
  subjectId,
  environmentId,
  reference,
}: {
  reactions: ReadonlyArray<IssueReaction>;
  canReact: boolean;
  subjectId?: string | undefined;
  environmentId: EnvironmentId;
  reference: IssueRef;
}) {
  const react = useAtomCommand(issueEnvironment.react, { reportFailure: false });
  return (
    <ReactionBar
      reactions={reactions}
      canReact={canReact}
      onReact={async (content, reacted) => {
        const result = await react({
          environmentId,
          input: {
            ...reference,
            ...(subjectId === undefined ? {} : { subjectId }),
            content,
            reacted,
          },
        });
        return result._tag !== "Failure";
      }}
    />
  );
}

function IssueLabelPicker({
  environmentId,
  reference,
  detail,
  allowed,
  disabledReason,
}: {
  environmentId: EnvironmentId;
  reference: IssueRef;
  detail: IssueDetail;
  allowed: boolean;
  disabledReason: string;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [picks, setPicks] = useState(noIssuePicks<IssueLabelCandidate>);
  const current = issuePicksFor(picks, detail, open);
  const draft = current.draft;
  const candidatesQuery = useEnvironmentQuery(
    open ? issueEnvironment.candidates({ environmentId, input: reference }) : null,
  );
  const update = useAtomCommand(issueEnvironment.update, { reportFailure: false });
  const applied = new Set(detail.labels.map((label) => label.name));
  const needle = query.trim().toLowerCase();
  const candidates = (candidatesQuery.data?.labels ?? []).filter(
    (label) =>
      needle.length === 0 ||
      label.name.toLowerCase().includes(needle) ||
      (label.description ?? "").toLowerCase().includes(needle),
  );
  const onOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) {
      // Picks made against an older read are not this picker's any more.
      setPicks(issuePicksFor(picks, detail, false));
      return;
    }
    const labels = issueWriteAfterPicks(
      issueLabelsAfterPicks(detail, draft),
      detail.labels.map((label) => label.name),
      current.written,
    );
    if (labels === null) return;
    const sent = { ...current, written: labels };
    setPicks(sent);
    void update({ environmentId, input: { ...reference, labels } }).then((result) => {
      if (result._tag !== "Failure") {
        refreshIssueLists(environmentId);
        return;
      }
      setPicks((latest) => issuePicksAfterFailedWrite(latest, sent));
      toastManager.add({
        type: "error",
        title: m(msg("Could not change labels")),
        description: readableFailure(
          squashAtomCommandFailure(result),
          m(msg("The tracker refused it.")),
        ),
      });
    });
  };
  return (
    <PullRequestCandidatePicker
      icon={<PlusIcon className="size-3.5" />}
      label={gt`Change labels`}
      allowed={allowed}
      disabledReason={disabledReason}
      open={open}
      onOpenChange={onOpenChange}
      query={query}
      onQueryChange={setQuery}
      searchLabel={gt`Search labels`}
      isPending={candidatesQuery.isPending && candidatesQuery.data === null}
      error={candidatesQuery.data === null ? candidatesQuery.error : null}
      candidates={candidates}
      emptyLabel={gt`This tracker has no labels.`}
      noMatchLabel={gt`No label matches that.`}
      errorLabel={gt`The labels could not be read.`}
      truncated={candidatesQuery.data?.truncated === true}
      truncatedLabel={gt`More labels exist than are listed here.`}
      candidateKey={(candidate) => candidate.name}
      onSelect={(candidate) =>
        setPicks({
          ...current,
          draft: toggleSelection(draft, candidate.name, candidate, applied.has(candidate.name)),
        })
      }
    >
      {(candidate) => {
        const dot = pullRequestLabelColor(candidate.color);
        return (
          <>
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full bg-muted-foreground"
              {...(dot ? { style: { backgroundColor: dot } } : {})}
            />
            <span className="min-w-0 flex-1 truncate">
              {candidate.name}
              {candidate.description ? (
                <span className="text-muted-foreground"> · {candidate.description}</span>
              ) : null}
            </span>
            {isSelected(draft, candidate.name, applied.has(candidate.name)) ? (
              <CheckIcon
                aria-label={gt({ context: "label is applied to the issue" })`Applied`}
                className="size-3.5 shrink-0"
              />
            ) : null}
          </>
        );
      }}
    </PullRequestCandidatePicker>
  );
}

function IssueAssigneePicker({
  environmentId,
  reference,
  detail,
  allowed,
  disabledReason,
}: {
  environmentId: EnvironmentId;
  reference: IssueRef;
  detail: IssueDetail;
  allowed: boolean;
  disabledReason: string;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [picks, setPicks] = useState(noIssuePicks<IssueAssigneeCandidate>);
  const current = issuePicksFor(picks, detail, open);
  const draft = current.draft;
  const candidatesQuery = useEnvironmentQuery(
    open ? issueEnvironment.candidates({ environmentId, input: reference }) : null,
  );
  const debouncedQuery = useDebouncedValue(query.trim(), 250);
  const searchable = candidatesQuery.data?.assigneeSearch === true;
  const hostQuery = searchable && debouncedQuery.length > 0 ? debouncedQuery : null;
  const search = useEnvironmentQuery(
    open && hostQuery !== null
      ? issueEnvironment.candidates({ environmentId, input: { ...reference, query: hostQuery } })
      : null,
  );
  const view = issueAssigneeSearchView({
    loaded: candidatesQuery.data?.assignees ?? [],
    searchable,
    query,
    debouncedQuery,
    search,
  });
  const update = useAtomCommand(issueEnvironment.update, { reportFailure: false });
  const candidates = view.candidates;
  const onOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) {
      // Picks made against an older read are not this picker's any more.
      setPicks(issuePicksFor(picks, detail, false));
      return;
    }
    const assignees = issueWriteAfterPicks(
      issueAssigneesAfterPicks(detail, draft),
      detail.assignees.map((actor) => actor.login),
      current.written,
    );
    if (assignees === null) return;
    const sent = { ...current, written: assignees };
    setPicks(sent);
    void update({ environmentId, input: { ...reference, assignees } }).then((result) => {
      if (result._tag !== "Failure") {
        refreshIssueLists(environmentId);
        return;
      }
      setPicks((latest) => issuePicksAfterFailedWrite(latest, sent));
      toastManager.add({
        type: "error",
        title: m(msg("Could not change assignees")),
        description: readableFailure(
          squashAtomCommandFailure(result),
          m(msg("The tracker refused it.")),
        ),
      });
    });
  };
  return (
    <PullRequestCandidatePicker
      icon={<UserPlusIcon className="size-3.5" />}
      label={gt`Change assignees`}
      allowed={allowed}
      disabledReason={disabledReason}
      open={open}
      onOpenChange={onOpenChange}
      query={query}
      onQueryChange={setQuery}
      searchLabel={gt`Search people`}
      isPending={(candidatesQuery.isPending && candidatesQuery.data === null) || view.pending}
      error={candidatesQuery.data === null ? candidatesQuery.error : view.error}
      candidates={candidates}
      emptyLabel={gt`Nobody can be assigned here.`}
      noMatchLabel={gt`Nobody matches that.`}
      errorLabel={gt`The people could not be read.`}
      truncated={candidatesQuery.data?.truncated === true}
      truncatedLabel={gt`More people exist than are listed here.`}
      candidateKey={(candidate) => candidate.id}
      onSelect={(candidate) =>
        setPicks({
          ...current,
          draft: toggleSelection(
            draft,
            candidate.id,
            candidate,
            issueAssigneeHeld(detail, candidate),
          ),
        })
      }
    >
      {(candidate) => (
        <>
          <PullRequestActorLabel actor={candidate} tooltip={false} className="min-w-0 flex-1" />
          {isSelected(draft, candidate.id, issueAssigneeHeld(detail, candidate)) ? (
            <CheckIcon
              aria-label={gt({ context: "person is assigned to the issue" })`Assigned`}
              className="size-3.5 shrink-0"
            />
          ) : null}
        </>
      )}
    </PullRequestCandidatePicker>
  );
}

/** The sentence for an event, its source shown as a link where the tracker named one. */
function IssueEventText({
  event,
  sentence,
  onOpen,
  onOpenUrl,
}: {
  event: IssueEvent;
  sentence: string;
  /** Opens the source beside this issue, and says whether it did; if not, the link goes to the host. */
  onOpen: (source: IssueEventReference) => boolean;
  onOpenUrl: (url: string, event: MouseEvent) => void;
}) {
  const source = event.reference;
  const at = event.detail === null ? -1 : sentence.indexOf(event.detail);
  if (source === undefined || event.detail === null || at < 0) return <span>{sentence}</span>;
  return (
    <span>
      {sentence.slice(0, at)}
      <InlineButton
        tone="muted"
        render={<a href={source.url} target="_blank" rel="noopener noreferrer" />}
        onPointerEnter={source.kind === "pull-request" ? preloadPullRequestDetailPanel : undefined}
        onFocus={source.kind === "pull-request" ? preloadPullRequestDetailPanel : undefined}
        onClick={(click) => {
          if (!click.metaKey && !click.ctrlKey && onOpen(source)) click.preventDefault();
          else onOpenUrl(source.url, click);
        }}
      >
        {event.detail}
      </InlineButton>
      {sentence.slice(at + event.detail.length)}
    </span>
  );
}

const issueScrollPositions = new LRUCache<number>(128, 64 * 1024);

export function IssueDetailPanel({
  environmentId,
  reference,
  threadRef = null,
  listEntry = null,
  onPage = false,
  onSelectPullRequest,
  onSelectIssue,
}: {
  environmentId: EnvironmentId;
  reference: IssueRef;
  /** The list row this issue was opened from, shown until the detail arrives. */
  listEntry?: IssueListEntry | null;
  /** It fills the issues page, so its tools go to the window's top row. */
  onPage?: boolean;
  threadRef?: ScopedThreadRef | null;
  /** Opens a linked change request beside this one; absent, the link goes to the host. */
  onSelectPullRequest?: ((reference: PullRequestRef) => void) | undefined;
  /** Opens a referenced issue beside this one; absent, the link goes to the host. */
  onSelectIssue?: ((reference: IssueRef & { readonly url: string }) => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const detailAtom = issueEnvironment.detail({ environmentId, input: reference });
  const detailQuery = useEnvironmentQuery(detailAtom);
  const registry = useContext(RegistryContext);
  const [pager] = useState(() => createIssueCommentPager(detailAtom));
  const { comments, nextCursor, loadingOlder, canLoadOlder } = useAtomValue(pager.view);
  const detail = detailQuery.data;
  const canWrite = useAtomValue(issueEnvironment.comment.permissionAtom(environmentId));
  const projects = useProjects();
  const cwd =
    projects.find((p) => p.environmentId === environmentId && p.id === reference.projectId)
      ?.workspaceRoot ?? "";

  const loadComments = useAtomCommand(issueEnvironment.comments, { reportFailure: false });
  const update = useAtomCommand(issueEnvironment.update, { reportFailure: false });
  const setState = useAtomCommand(issueEnvironment.setState, { reportFailure: false });
  const openLink = useOpenLink(threadRef);
  const [editing, setEditing] = useState<"title" | "body" | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [changingState, setChangingState] = useState(false);
  const listPanelRef = useContext(PullRequestMarkdownPanelContext);
  const panelRef = threadRef ?? listPanelRef;
  const scrollKey =
    detail === null
      ? null
      : JSON.stringify([
          panelRef.environmentId,
          panelRef.threadId,
          environmentId,
          reference.projectId,
          detail.url,
        ]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const restoringScroll = useRef(false);
  const editTitleButtonRef = useRef<HTMLButtonElement>(null);
  const titleFormRef = useRef<HTMLFormElement>(null);
  const editDescriptionButtonRef = useRef<HTMLButtonElement>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- restores the issue scroller before paint, including when detail loads after a remount
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scrollKey === null || scroller === null) return;
    const scrollTop = issueScrollPositions.get(scrollKey) ?? 0;
    if (scrollTop === 0) return;
    restoringScroll.current = true;
    return holdScrollTop(scroller, scrollTop, () => {
      restoringScroll.current = false;
    });
  }, [scrollKey]);

  if (detail === null) {
    if (detailQuery.error !== null && !detailQuery.isPending) {
      return (
        <PullRequestsUnavailableState
          title={gt`Could not load this issue`}
          error={detailQuery.error}
          onRetry={detailQuery.refresh}
        />
      );
    }
    return <IssueDetailGhost seed={listEntry} threadRef={threadRef ?? undefined} />;
  }

  const access = issueWriteAccess(detail, canWrite, messages);
  const { blocked } = access;
  const canComment = access.comment;
  const canEdit = access.edit;
  const canLabel = access.labels;
  const canAssign = access.assignees;
  const canReact = access.react;
  const otherStates = access.states;

  const host = reference.host === undefined ? {} : { host: reference.host };
  const openEventSource = (source: IssueEventReference) => {
    if (source.kind === "pull-request") {
      if (!onSelectPullRequest) return false;
      onSelectPullRequest({
        projectId: reference.projectId,
        ...host,
        repository: source.repository,
        number: source.number,
      });
      return true;
    }
    if (!onSelectIssue) return false;
    onSelectIssue({
      projectId: reference.projectId,
      tracker: reference.tracker,
      ...host,
      scope: source.repository,
      key: String(source.number),
      url: source.url,
    });
    return true;
  };

  const loadOlder = async () => {
    const failure = await pager.loadOlder(registry, (cursor) =>
      loadComments({ environmentId, input: { ...reference, cursor } }),
    );
    if (failure) {
      toastManager.add({ type: "error", title: m(msg("Older comments could not be read")) });
    }
  };

  const cancelEditing = (target: "title" | "body") => {
    flushSync(() => setEditing(null));
    if (target === "title") {
      editTitleButtonRef.current?.focus({ preventScroll: true });
      return;
    }
    editDescriptionButtonRef.current?.focus({ preventScroll: true });
  };

  const save = async (patch: { title?: string; body?: string }) => {
    setSaving(true);
    const result = await update({ environmentId, input: { ...reference, ...patch } });
    setSaving(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: m(msg("The issue could not be updated")),
        description: readableFailure(
          squashAtomCommandFailure(result),
          m(msg("The tracker refused it.")),
        ),
      });
      return;
    }
    refreshIssueLists(environmentId);
    // The disabled input drops focus to body while saving; don't steal it if the user moved on.
    const active = document.activeElement;
    const focusHeld = active === document.body || titleFormRef.current?.contains(active) === true;
    if (patch.title !== undefined && focusHeld) cancelEditing("title");
    else setEditing(null);
  };

  const writeLabels = async (labels: ReadonlyArray<string>) => {
    const result = await update({ environmentId, input: { ...reference, labels } });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: m(msg("Could not change labels")),
        description: readableFailure(
          squashAtomCommandFailure(result),
          m(msg("The tracker refused it.")),
        ),
      });
      return false;
    }
    refreshIssueLists(environmentId);
    return true;
  };

  const moveTo = async (state: string) => {
    if (changingState) return;
    setChangingState(true);
    const result = await setState({
      environmentId,
      input: { ...reference, state },
    });
    setChangingState(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: m(msg("The state could not be changed")),
        description: readableFailure(
          squashAtomCommandFailure(result),
          m(msg("The tracker refused it.")),
        ),
      });
      return;
    }
    refreshIssueLists(environmentId);
  };

  const refresh = () =>
    void pager.refresh(registry, () => {
      issueEnvironment.oweDetailRefresh(registry, detailAtom);
      return executeAtomQuery(registry, detailAtom, {
        refresh: true,
        reportFailure: false,
      });
    });
  const openTrackerUrl = (url: string, event: MouseEvent) => {
    event.preventDefault();
    void openLink(url, { event }).catch(console.error);
  };
  const rememberScroll = (event: UIEvent<HTMLDivElement>) => {
    if (scrollKey === null || restoringScroll.current) return;
    issueScrollPositions.set(scrollKey, event.currentTarget.scrollTop, 8 + scrollKey.length * 2);
  };
  const selectLinkedPullRequest = (link: IssueLinkedPullRequest) =>
    onSelectPullRequest?.({
      projectId: reference.projectId,
      ...host,
      repository: link.repository,
      number: link.number,
    });
  const editTitleButton = (
    <PullRequestEditButton
      ref={editTitleButtonRef}
      aria-label={gt`Edit title`}
      onClick={() => {
        setTitleDraft(detail.title);
        setEditing("title");
      }}
    />
  );
  const commentBody = (comment: IssueComment) => (
    <PullRequestCommentBody
      expandedKey={`${scrollKey}:${comment.id}`}
      text={comment.body}
      cwd={cwd}
      environmentId={environmentId}
      threadRef={threadRef}
    />
  );
  const titleForm = (
    <form
      ref={titleFormRef}
      className="mt-1 flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const next = titleDraft.trim();
        if (next.length > 0 && next !== detail.title) void save({ title: next });
        else cancelEditing("title");
      }}
    >
      <Input
        autoFocus
        aria-label={gt`Issue title`}
        value={titleDraft}
        disabled={saving}
        onChange={(event) => setTitleDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          cancelEditing("title");
        }}
      />
      <Button type="submit" size="sm" disabled={saving}>
        <T>Save</T>
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={saving}
        onClick={() => cancelEditing("title")}
      >
        <T>Cancel</T>
      </Button>
    </form>
  );
  const descriptionContent =
    editing === "body" ? (
      <PullRequestMarkdownEditor
        value={detail.body}
        cwd={cwd}
        environmentId={environmentId}
        threadRef={threadRef}
        label={gt`Description`}
        completionScope={null}
        saving={saving}
        allowEmpty
        onSave={(next) => void save({ body: next })}
        onCancel={() => cancelEditing("body")}
      />
    ) : (
      <PullRequestMarkdown
        text={detail.body.trim().length > 0 ? detail.body : gt`_No description provided._`}
        cwd={cwd}
        environmentId={environmentId}
        threadRef={threadRef}
      />
    );
  const labelPicker = detail.capabilities.labels ? (
    <IssueLabelPicker
      environmentId={environmentId}
      reference={reference}
      detail={detail}
      allowed={canLabel}
      disabledReason={blocked ?? gt`Changing labels needs triage access on this tracker.`}
    />
  ) : null;
  const assigneePicker = detail.capabilities.assignees ? (
    <IssueAssigneePicker
      environmentId={environmentId}
      reference={reference}
      detail={detail}
      allowed={canAssign}
      disabledReason={blocked ?? gt`Changing assignees needs triage access on this tracker.`}
    />
  ) : null;
  const threadLinks = (
    <IssueThreadLinks
      key={`${environmentId}:${detail.url}`}
      environmentId={environmentId}
      reference={{ ...reference, host: reference.host ?? detail.host }}
      issue={detail}
      threadRef={threadRef}
    />
  );
  const workflowRuns = (
    <WorkflowRunsAbout
      environmentId={environmentId}
      item={{
        subject: detail.url,
        issue: { ...reference, host: reference.host ?? detail.host },
      }}
    />
  );
  const olderComments =
    nextCursor !== null ? (
      <Button
        size="sm"
        variant="outline"
        className="self-start"
        disabled={!canLoadOlder}
        onClick={() => void loadOlder()}
      >
        {loadingOlder ? <T>Loading…</T> : <T>Load older comments</T>}
      </Button>
    ) : null;
  const composer = detail.capabilities.comment ? (
    <IssueCommentComposer
      environmentId={environmentId}
      reference={reference}
      issueUrl={detail.url}
      blocked={canComment ? null : (blocked ?? gt`You cannot comment here.`)}
      audiences={detail.commentAudiences === true}
    />
  ) : null;

  return (
    <TrackerTicket
      detail={detail}
      onPage={onPage}
      scrollRef={scrollRef}
      onScroll={rememberScroll}
      title={
        editing === "title" ? (
          titleForm
        ) : (
          <div className="group flex items-start gap-2">
            <h2 className="min-w-0 text-xl font-semibold wrap-anywhere">{detail.title}</h2>
            {canEdit ? editTitleButton : null}
          </div>
        )
      }
      description={
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">{descriptionContent}</div>
          {canEdit && editing !== "body" ? (
            <Button
              ref={editDescriptionButtonRef}
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Edit description`}
              onClick={() => setEditing("body")}
            >
              <PencilIcon aria-hidden />
            </Button>
          ) : null}
        </div>
      }
      labelPicker={labelPicker}
      onLabels={canLabel ? writeLabels : null}
      assigneePicker={assigneePicker}
      movable={otherStates.length > 0}
      moving={changingState}
      onMove={(state) => void moveTo(state)}
      workflowRuns={workflowRuns}
      comments={comments}
      olderComments={olderComments}
      renderEventText={(event, sentence) => (
        <IssueEventText
          event={event}
          sentence={sentence}
          onOpen={openEventSource}
          onOpenUrl={openTrackerUrl}
        />
      )}
      commentBody={commentBody}
      renderReactions={(comment) => {
        const reactions = comment === null ? detail.reactions : comment.reactions;
        return reactions === undefined ? null : (
          <IssueReactionBar
            reactions={reactions}
            canReact={canReact}
            subjectId={comment?.id}
            environmentId={environmentId}
            reference={reference}
          />
        );
      }}
      onSelectPullRequest={onSelectPullRequest ? selectLinkedPullRequest : null}
      composer={composer}
      threadLinks={threadLinks}
      refreshing={detailQuery.isPending}
      refreshError={detailQuery.isPending ? null : detailQuery.error}
      onRefresh={refresh}
      onOpenUrl={openTrackerUrl}
      blocked={blocked}
    />
  );
}
