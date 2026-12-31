import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import type { EnvironmentId, PullRequestDetailView, PullRequestRef } from "@yunoo/contracts";
import { XIcon } from "~/icons";
import { useGT, plural, part, select } from "gt-react";
import { useRef, useState } from "react";

import { Button } from "../ui/button";
import { OpenPopupRegistration } from "../ui/open-popups";
import { Popover, PopoverClose, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { PullRequestCommentForm } from "./PullRequestCommentForm";
import { PullRequestReviewForm } from "./PullRequestReviewForm";
import { usePendingReviewComments } from "./pullRequestReviewStore";
import { pullRequestCompletionScope } from "./PullRequestMarkdownTextarea";

import { changeRequestTermKind } from "./changeRequestTerm";

export function PullRequestComposer({
  environmentId,
  reference,
  detail,
  shownHeadSha,
  actionPending,
  onCommentAction,
  onCommented,
  onReviewSubmitted,
  openReviewRequest,
}: {
  environmentId: EnvironmentId;
  reference: PullRequestRef;
  detail: PullRequestDetailView;
  /** The head the reader was shown, which a background refresh of `detail` can run ahead of. */
  shownHeadSha: string | undefined;
  actionPending: boolean;
  onCommentAction: (
    body: string,
    action: "close" | "reopen",
  ) => Promise<{ readonly commentPosted: boolean }>;
  onCommented: () => void;
  onReviewSubmitted: () => void;
  openReviewRequest?: number | undefined;
}) {
  const gt = useGT();
  const term = changeRequestTermKind(sourceControlClients.get(detail.provider).changeRequest);
  const [open, setOpen] = useState(false);
  const [reviewPending, setReviewPending] = useState(false);
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const reviewRef = useRef<HTMLTextAreaElement>(null);
  const pendingComments = usePendingReviewComments(reference);
  const [answeredOpenRequest, setAnsweredOpenRequest] = useState(openReviewRequest);
  if (openReviewRequest !== answeredOpenRequest) {
    setAnsweredOpenRequest(openReviewRequest);
    setOpen(true);
  }

  const canComment = detail.capabilities.comment && detail.viewerPermissions.comment;
  const verdicts = detail.capabilities.review.verdicts.filter((verdict) =>
    detail.viewerPermissions.verdicts.includes(verdict),
  );
  if (!canComment && verdicts.length === 0) return null;

  // The button is for the opinion: the comment has its field under the tabs.
  const reviews = verdicts.length > 0;
  const pendingLabel = gt`${plural(
    { count: pendingComments.length },
    {
      one: part`Review ${select(
        { term },
        {
          mr: "merge request",
          cr: "change request",
          other: "pull request",
        },
      )}, ${{ count: pendingComments.length }} comment pending`,
      other: part`Review ${select(
        { term },
        {
          mr: "merge request",
          cr: "change request",
          other: "pull request",
        },
      )}, ${{ count: pendingComments.length }} comments pending`,
    },
  )}`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {open ? <OpenPopupRegistration /> : null}
      <PopoverTrigger
        render={<Button size="xs" variant="outline" />}
        aria-description={pendingComments.length > 0 ? pendingLabel : undefined}
      >
        {reviews ? gt`Give my opinion` : gt({ context: "verb, write a comment" })`Comment`}
        {pendingComments.length > 0 ? (
          <span aria-hidden className="text-nd-text-muted tabular-nums">
            {pendingComments.length}
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverPopup
        keepMounted
        side="bottom"
        align="end"
        sideOffset={8}
        width="lg"
        initialFocus={reviews ? reviewRef : commentRef}
        aria-label={gt`${select(
          { term },
          {
            mr: "Merge request",
            cr: "Change request",
            other: "Pull request",
          },
        )} composer`}
      >
        {/* The forms stay mounted, to keep drafts and submit guards across dismissal. */}
        {reviews ? (
          <PullRequestReviewForm
            active={open}
            environmentId={environmentId}
            reference={reference}
            headSha={shownHeadSha}
            completionScope={pullRequestCompletionScope(detail, environmentId, reference)}
            term={term}
            verdicts={verdicts}
            requestChangesSummaryRequired={sourceControlClients
              .get(detail.provider)
              .reviewSummaryRequired("request-changes")}
            textareaRef={reviewRef}
            pending={reviewPending}
            onPendingChange={setReviewPending}
            onSubmitted={() => {
              setOpen(false);
              onReviewSubmitted();
            }}
            // A refusal usually means new commits, so show what the host has now.
            onRefused={onReviewSubmitted}
            opinion={{
              host: sourceControlClients.get(detail.provider).label,
              onCancel: () => setOpen(false),
            }}
          />
        ) : (
          <>
            <div className="mb-3 flex items-center justify-between gap-2">
              <PopoverTitle>
                {gt`Comment on ${select(
                  { term },
                  {
                    mr: "merge request",
                    cr: "change request",
                    other: "pull request",
                  },
                )}`}
              </PopoverTitle>
              <PopoverClose
                render={<Button size="icon-xs" variant="ghost" />}
                aria-label={gt`Close composer`}
              >
                <XIcon className="size-3.5" />
              </PopoverClose>
            </div>
            <PullRequestCommentForm
              active={open}
              environmentId={environmentId}
              reference={reference}
              detail={detail}
              actionPending={actionPending}
              textareaRef={commentRef}
              onCommentAction={onCommentAction}
              onCommented={onCommented}
              onClose={() => setOpen(false)}
            />
          </>
        )}
      </PopoverPopup>
    </Popover>
  );
}
