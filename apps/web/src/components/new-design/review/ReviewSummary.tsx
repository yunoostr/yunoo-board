import type { PullRequestActor, PullRequestLabel, YunooIssue } from "@yunoo/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages, part, plural } from "gt-react";
import type { ComponentProps, ReactNode, Ref } from "react";

import { useEnvironmentYunooIssues } from "~/state/yunooIssues";
import type { PullRequestReviewOutcome } from "../../pullRequest/pullRequestDetail.logic";
import { pullRequestLabelColor } from "../../pullRequest/pullRequestList.logic";
import {
  PullRequestActorLabel,
  PullRequestReviewOutcomeIcon,
  pullRequestReviewOutcomeLabel,
  pullRequestReviewOutcomeStaleLabel,
} from "../../pullRequest/pullRequestPresentation";
import { YunooIssueStatusIcon } from "../../yunooIssues/YunooIssueIcons";
import {
  TICKET_CARD_ROW_CLASS,
  TICKET_ROW_LINK_CLASS,
  TicketCard,
  TicketLabel,
  TicketLayout,
  TicketSection,
} from "../ticket/TicketLayout";
import { ReviewSummarySlot } from "./ReviewSummarySlots";

/** The Summary of a pull request: what changes and what was said, and who is on it beside that. */
export function ReviewSummary({
  scrollRef,
  onScroll,
  aside,
  children,
}: {
  readonly scrollRef: Ref<HTMLDivElement>;
  readonly onScroll: ComponentProps<"div">["onScroll"];
  readonly aside: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <TicketLayout
      scrollRef={scrollRef}
      onScroll={onScroll}
      tabIndex={-1}
      data-workspace-focus-default
      data-pull-request-summary-scroll
      className="h-full outline-none"
      title={<ReviewSummarySlot name="head" />}
      fieldsLast
      fields={
        <>
          {aside}
          <ReviewSummarySlot name="threads" />
        </>
      }
    >
      {children}
    </TicketLayout>
  );
}

export interface Reviewer {
  readonly key: string;
  readonly actor: PullRequestActor | null;
  readonly outcome: PullRequestReviewOutcome | null;
  readonly stale: boolean;
  /** Their remarks on the code that nobody settled yet. */
  readonly remarks: number;
}

export function Reviewers({
  reviewers,
  picker,
}: {
  readonly reviewers: ReadonlyArray<Reviewer>;
  readonly picker: ReactNode;
}) {
  const gt = useGT();
  const resolve = useMessages();
  return (
    <TicketSection title={gt({ context: "who reviews a pull request" })`Review`} actions={picker}>
      <TicketCard>
        {reviewers.length === 0 ? (
          <li className={`${TICKET_CARD_ROW_CLASS} text-nd-text-muted`}>
            <T>Nobody reviews it yet</T>
          </li>
        ) : null}
        {reviewers.map(({ key, actor, outcome, stale, remarks }) => {
          const said = [
            ...(outcome === null
              ? []
              : [
                  stale
                    ? pullRequestReviewOutcomeStaleLabel(outcome, resolve)
                    : pullRequestReviewOutcomeLabel(outcome, resolve),
                ]),
            ...(remarks === 0
              ? []
              : [
                  gt`${plural(
                    { count: remarks },
                    {
                      one: part`${{ count: remarks }} remark`,
                      other: part`${{ count: remarks }} remarks`,
                    },
                  )}`,
                ]),
          ];
          return (
            <li key={key} className={`${TICKET_CARD_ROW_CLASS} flex-wrap`}>
              <PullRequestActorLabel actor={actor} className="flex-1" />
              <span className="flex min-w-0 items-center gap-1.5 text-xs text-nd-text-muted">
                {outcome === null ? null : <PullRequestReviewOutcomeIcon outcome={outcome} />}
                {said.length === 0
                  ? gt({ context: "a reviewer who was asked" })`Not reviewed yet`
                  : said.join(", ")}
              </span>
            </li>
          );
        })}
      </TicketCard>
    </TicketSection>
  );
}

export function ReviewLabels({
  labels,
  picker,
  onRemove,
}: {
  readonly labels: ReadonlyArray<PullRequestLabel>;
  readonly picker: ReactNode;
  /** Null when they cannot change. */
  readonly onRemove: ((name: string) => void) | null;
}) {
  const gt = useGT();
  return (
    <TicketSection title={gt`Labels`}>
      <div className="flex flex-wrap items-center gap-1.5">
        {labels.map((label) => (
          <TicketLabel
            key={label.name}
            dot={pullRequestLabelColor(label.color)}
            hint={label.description}
            removeLabel={gt`Remove the label ${{ name: label.name }}`}
            onRemove={onRemove === null ? undefined : () => onRemove(label.name)}
          >
            {label.name}
          </TicketLabel>
        ))}
        {labels.length === 0 ? (
          <span className="text-nd-text-muted">
            <T context="no labels">None</T>
          </span>
        ) : null}
        {picker}
      </div>
    </TicketSection>
  );
}

const sameAddress = (issue: YunooIssue, url: string) =>
  issue.pullRequestUrl?.trim().replace(/\/+$/u, "").toLowerCase() ===
  url.replace(/\/+$/u, "").toLowerCase();

/** Yunoo's own issues that name this pull request. A tracker's are not known from here. */
export function ReviewTickets({ url }: { readonly url: string }) {
  const gt = useGT();
  const tickets = useEnvironmentYunooIssues().issues.filter((issue) => sameAddress(issue, url));
  if (tickets.length === 0) return null;
  return (
    <TicketSection title={gt`The issue it settles`}>
      <TicketCard>
        {tickets.map((issue) => (
          <li
            key={`${issue.environmentId}:${issue.id}`}
            className={`relative hover:bg-nd-hover ${TICKET_CARD_ROW_CLASS}`}
          >
            <YunooIssueStatusIcon status={issue.status} />
            <Link
              to="/yunoo-issues/$environmentId/$issueId"
              params={{ environmentId: issue.environmentId, issueId: issue.id }}
              className={TICKET_ROW_LINK_CLASS}
            >
              {issue.identifier}, {issue.title}
            </Link>
          </li>
        ))}
      </TicketCard>
    </TicketSection>
  );
}
