import { issueEventSentence } from "@yunoo/client-runtime/issue-presentation";
import type {
  IssueComment,
  IssueDetail,
  IssueEvent,
  IssueLinkedPullRequest,
  IssueState,
} from "@yunoo/contracts";
import { ExternalLinkIcon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { useState, type MouseEvent, type ReactNode, type Ref, type UIEventHandler } from "react";

import { useProjects } from "~/state/entities";
import { trackerIssueStatus } from "../lists/issueGroups";
import { preloadPullRequestDetailPanel } from "../../chat/rightPanelSurfacePreload";
import { issueTrackerPresentation } from "../../issue/issuePresentation";
import { ProjectFavicon } from "../../ProjectFavicon";
import { pullRequestLabelColor } from "../../pullRequest/pullRequestList.logic";
import {
  PullRequestActorAvatar,
  PullRequestActorLabel,
  PullRequestStateGlyph,
} from "../../pullRequest/pullRequestPresentation";
import { RelativeTime } from "../../RelativeTime";
import { Alert, AlertDescription, AlertTitle } from "../../ui/alert";
import { Badge } from "../../ui/badge";
import { Button, InlineButton } from "../../ui/button";
import { RefreshIcon } from "../../ui/refresh-icon";
import { YunooIssueStatusIcon } from "../../yunooIssues/YunooIssueIcons";
import { FrameTools } from "../appFrameSlots";
import { ChoiceMenu } from "./ChoiceMenu";
import {
  TICKET_CARD_ROW_CLASS,
  TICKET_ROW_LINK_CLASS,
  TicketCard,
  TicketComment,
  TicketEvent,
  TicketField,
  TicketLabel,
  TicketLayout,
  TicketSection,
  TicketTimeline,
} from "./TicketLayout";

type OpenUrl = (url: string, event: MouseEvent) => void;

/** The labels, each gone from the page as soon as it is taken off. */
function Labels({
  detail,
  picker,
  onChange,
}: {
  readonly detail: IssueDetail;
  readonly picker: ReactNode;
  /** Writes the whole set, and says whether the tracker took it. Null when they cannot change. */
  readonly onChange: ((labels: ReadonlyArray<string>) => Promise<boolean>) | null;
}) {
  const gt = useGT();
  const [removed, setRemoved] = useState<ReadonlyArray<string>>([]);
  // Once a read no longer has it, it is gone: put back later, it must show.
  const pending = removed.filter((name) => detail.labels.some((label) => label.name === name));
  if (pending.length !== removed.length) setRemoved(pending);
  const shown = detail.labels.filter((label) => !pending.includes(label.name));
  const remove = async (name: string) => {
    if (onChange === null) return;
    setRemoved([...pending, name]);
    const taken = await onChange(
      shown.filter((label) => label.name !== name).map((label) => label.name),
    );
    if (!taken) setRemoved((current) => current.filter((entry) => entry !== name));
  };
  return (
    <TicketSection title={gt`Labels`}>
      <div className="flex flex-wrap items-center gap-1.5">
        {shown.map((label) => (
          <TicketLabel
            key={label.name}
            dot={pullRequestLabelColor(label.color)}
            hint={label.description}
            removeLabel={gt`Remove the label ${{ name: label.name }}`}
            onRemove={onChange === null ? undefined : () => void remove(label.name)}
          >
            {label.name}
          </TicketLabel>
        ))}
        {shown.length === 0 ? (
          <span className="text-nd-text-muted">
            <T context="no labels">None</T>
          </span>
        ) : null}
        {picker}
      </div>
    </TicketSection>
  );
}

function LinkedPullRequest({
  link,
  scope,
  onSelect,
}: {
  readonly link: IssueLinkedPullRequest;
  /** The issue's own repository, left off a pull request that lives in it. */
  readonly scope: string;
  /** Opens it here; without it the link goes to the host. */
  readonly onSelect: (() => void) | null;
}) {
  const name = `${link.repository.toLowerCase() === scope.toLowerCase() ? "" : link.repository}#${link.number}`;
  return (
    <li className={`relative hover:bg-nd-hover ${TICKET_CARD_ROW_CLASS}`}>
      <PullRequestStateGlyph state={link.state} isDraft={link.isDraft} />
      {onSelect === null ? (
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          className={TICKET_ROW_LINK_CLASS}
        >
          {link.title}
        </a>
      ) : (
        <button
          type="button"
          onPointerEnter={preloadPullRequestDetailPanel}
          onFocus={preloadPullRequestDetailPanel}
          onClick={onSelect}
          className={TICKET_ROW_LINK_CLASS}
        >
          {link.title}
        </button>
      )}
      <span className="shrink-0 text-xs text-nd-text-faint">
        {link.closesIssue ? (
          <>
            <T>Closes this issue</T>
            {" · "}
          </>
        ) : null}
        {name}
      </span>
    </li>
  );
}

/** The page of an issue kept in GitHub, Linear, Jira or another tracker. */
export function TrackerTicket({
  detail,
  onPage,
  scrollRef,
  onScroll,
  title,
  description,
  labelPicker,
  onLabels,
  assigneePicker,
  movable,
  moving,
  onMove,
  workflowRuns,
  comments,
  olderComments,
  renderEventText,
  commentBody,
  renderReactions,
  onSelectPullRequest,
  composer,
  threadLinks,
  refreshing,
  refreshError,
  onRefresh,
  onOpenUrl,
  blocked,
}: {
  readonly detail: IssueDetail;
  /** It is the issues page's own view, so its tools go to the window's top row. */
  readonly onPage: boolean;
  readonly scrollRef: Ref<HTMLDivElement>;
  readonly onScroll: UIEventHandler<HTMLDivElement>;
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly labelPicker: ReactNode;
  readonly onLabels: ((labels: ReadonlyArray<string>) => Promise<boolean>) | null;
  readonly assigneePicker: ReactNode;
  readonly movable: boolean;
  readonly moving: boolean;
  readonly onMove: (state: string) => void;
  readonly workflowRuns: ReactNode;
  readonly comments: ReadonlyArray<IssueComment>;
  readonly olderComments: ReactNode;
  readonly renderEventText: (event: IssueEvent, sentence: string) => ReactNode;
  readonly commentBody: (comment: IssueComment) => ReactNode;
  readonly renderReactions: (comment: IssueComment | null) => ReactNode;
  readonly onSelectPullRequest: ((link: IssueLinkedPullRequest) => void) | null;
  readonly composer: ReactNode;
  readonly threadLinks: ReactNode;
  readonly refreshing: boolean;
  readonly refreshError: string | null;
  readonly onRefresh: () => void;
  readonly onOpenUrl: OpenUrl;
  /** Why nothing can be changed here; null when it can. */
  readonly blocked: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const project = useProjects().find((entry) => entry.id === detail.projectId);
  const tracker = issueTrackerPresentation(detail.tracker);
  const choice = (state: IssueState) => ({
    value: state.name,
    label: state.name,
    icon: <YunooIssueStatusIcon status={trackerIssueStatus(state)} />,
  });
  const current = choice(detail.state);
  const activity = [
    ...comments.map((comment) => ({ at: comment.createdAt, comment, event: null })),
    ...detail.events.map((event) => ({ at: event.createdAt, comment: null, event })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const tools = (
    <div className="flex h-full items-center justify-end gap-1">
      <span className="mr-1 text-xs text-nd-text-muted max-md:sr-only">
        {gt({ context: "an issue, followed by how long ago" })`Updated`}{" "}
        <RelativeTime timestamp={detail.updatedAt} />
      </span>
      {threadLinks}
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt`Refresh issue`}
        disabled={refreshing}
        onClick={onRefresh}
      >
        <RefreshIcon size="sm" refreshing={refreshing} />
      </Button>
    </div>
  );
  return (
    <TicketLayout
      scrollRef={scrollRef}
      onScroll={onScroll}
      tools={onPage ? <FrameTools>{tools}</FrameTools> : tools}
      notices={
        refreshError === null ? null : (
          <Alert variant="error">
            <AlertTitle>{gt`Could not refresh this issue`}</AlertTitle>
            <AlertDescription>{refreshError}</AlertDescription>
          </Alert>
        )
      }
      title={title}
      fields={
        <>
          <TicketCard aria-label={gt`Properties`}>
            <TicketField label={gt`Status`}>
              {movable ? (
                <ChoiceMenu
                  label={gt`Status`}
                  value={current}
                  choices={detail.states.map(choice)}
                  disabled={moving}
                  onChange={(name) => {
                    if (name !== detail.state.name) onMove(name);
                  }}
                />
              ) : (
                <>
                  {current.icon}
                  <span className="truncate">{current.label}</span>
                </>
              )}
            </TicketField>
            <TicketField label={gt`Assignees`}>
              <span className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1 py-1">
                {detail.assignees.length === 0 ? (
                  <span className="text-nd-text-muted">
                    <T context="no assignees">None</T>
                  </span>
                ) : (
                  detail.assignees.map((actor) => (
                    <PullRequestActorLabel key={actor.login} actor={actor} />
                  ))
                )}
              </span>
              {assigneePicker === null ? null : (
                <span className="-me-1.5 flex shrink-0">{assigneePicker}</span>
              )}
            </TicketField>
            <TicketField label={gt`Project`}>
              {project === undefined ? null : (
                <ProjectFavicon project={project} className="size-4.5 rounded-sm" />
              )}
              <span className="truncate">{detail.projectTitle}</span>
            </TicketField>
          </TicketCard>
          <Labels detail={detail} picker={labelPicker} onChange={onLabels} />
          <TicketSection title={gt`Where it comes from`}>
            <div className="flex flex-col items-start gap-1.5">
              <InlineButton
                aria-label={gt`Open ${{ issue: detail.displayKey }} on ${{ provider: tracker.providerName }}`}
                render={<a href={detail.url} target="_blank" rel="noopener noreferrer" />}
                onClick={(event) => onOpenUrl(detail.url, event)}
              >
                <tracker.Icon aria-hidden className="size-4" />
                {`${tracker.providerName}, ${detail.displayKey}`}
                <ExternalLinkIcon aria-hidden className="size-3" />
              </InlineButton>
              <p className="max-w-full truncate text-xs text-nd-text-muted">{detail.scope}</p>
              {detail.closedAt === null ? null : (
                <p className="text-xs text-nd-text-muted">
                  {gt({ context: "an issue, followed by how long ago" })`Closed`}{" "}
                  <RelativeTime timestamp={detail.closedAt} />
                </p>
              )}
              <p className="text-xs text-nd-text-muted">
                {blocked ??
                  gt`What you change here also changes on ${{ provider: tracker.providerName }}.`}
              </p>
            </div>
          </TicketSection>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {description}
        {renderReactions(null)}
        {workflowRuns}
      </div>
      {detail.linkedPullRequests.length === 0 ? null : (
        <TicketSection title={gt`Linked pull requests`}>
          <TicketCard>
            {detail.linkedPullRequests.map((link) => (
              <LinkedPullRequest
                key={`${link.repository}#${link.number}`}
                link={link}
                scope={detail.scope}
                onSelect={onSelectPullRequest === null ? null : () => onSelectPullRequest(link)}
              />
            ))}
          </TicketCard>
        </TicketSection>
      )}
      <TicketSection
        title={
          detail.commentCount > 0 ? gt`Activity (${{ count: detail.commentCount }})` : gt`Activity`
        }
      >
        {detail.commentsUnavailable ? (
          <p className="text-nd-text-muted">
            <T>Comments could not be loaded.</T>
          </p>
        ) : null}
        {olderComments}
        <TicketTimeline>
          <TicketEvent time={<RelativeTime timestamp={detail.createdAt} />}>
            <PullRequestActorLabel
              actor={detail.author}
              className="me-1 inline-flex align-bottom"
            />
            <T>created the issue</T>
          </TicketEvent>
          {activity.map(({ comment, event }) =>
            comment !== null ? (
              <TicketComment
                key={`c:${comment.id}`}
                avatar={<PullRequestActorAvatar actor={comment.author} className="size-6" />}
                name={comment.author?.login ?? "ghost"}
                badge={
                  comment.internal ? (
                    <Badge size="sm" variant="warning">
                      {gt`Internal note`}
                    </Badge>
                  ) : null
                }
                time={
                  comment.url ? (
                    <InlineButton
                      tone="muted"
                      render={<a href={comment.url} target="_blank" rel="noopener noreferrer" />}
                      onClick={(press) => onOpenUrl(comment.url!, press)}
                    >
                      <RelativeTime timestamp={comment.createdAt} />
                    </InlineButton>
                  ) : (
                    <RelativeTime timestamp={comment.createdAt} />
                  )
                }
                internal={comment.internal === true}
              >
                {commentBody(comment)}
                {renderReactions(comment)}
              </TicketComment>
            ) : (
              <TicketEvent
                key={`e:${event.id}`}
                time={<RelativeTime timestamp={event.createdAt} />}
              >
                <PullRequestActorLabel
                  actor={event.actor}
                  className="me-1 inline-flex align-bottom"
                />
                {renderEventText(event, issueEventSentence(event, messages))}
              </TicketEvent>
            ),
          )}
        </TicketTimeline>
        {composer}
      </TicketSection>
    </TicketLayout>
  );
}
