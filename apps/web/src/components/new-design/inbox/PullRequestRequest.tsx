import type { EnvironmentId, InboxPullRequestReadyItem } from "@yunoo/contracts";
import { T, Var, part, plural, select, useGT, useMessages } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useContext } from "react";

import { useOpenPrLink } from "~/lib/openPullRequestLink";
import { InboxActionsHeld } from "../../inbox/InboxActions";
import { useInboxPullRequest } from "../../inbox/InboxPullRequestDetail";
import {
  PullRequestDiffStat,
  reviewDecisionPresentation,
} from "../../pullRequest/pullRequestPresentation";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../ui/alert-dialog";
import {
  AnswerButton,
  RequestButton,
  RequestCard,
  RequestFact,
  RequestFacts,
  RequestFooter,
  RequestFooterSpace,
  RequestLetter,
} from "../requests/RequestCard";

/** A ready pull request as its host has it now, what its bot says of it, and the merge. */
export function PullRequestRequest(props: {
  readonly item: InboxPullRequestReadyItem;
  readonly environmentId: EnvironmentId;
  readonly botName: string | null;
  /** False for a request this version does not know how to accept. */
  readonly canAccept: boolean;
  /** What became of it, in place of the merge; null while it waits. */
  readonly ending: ReactNode;
}) {
  const { item, botName, ending } = props;
  const { pullRequest } = item;
  const gt = useGT();
  const m = useMessages();
  const held = useContext(InboxActionsHeld);
  const openPrLink = useOpenPrLink();
  const state = useInboxPullRequest(props);
  const { changedFiles, detail, mergeMethod, unresolved } = state;
  const canMerge = state.canMerge && !held;
  const review =
    pullRequest.reviewDecision === null
      ? null
      : reviewDecisionPresentation(pullRequest.reviewDecision);
  const headSha = pullRequest.headSha ?? detail?.headSha;
  return (
    <>
      <RequestCard className="mt-4">
        {state.changed ? (
          <p className="flex items-start gap-2 px-3.5 py-2 text-warning-foreground">
            <TriangleAlertIcon aria-hidden className="mt-0.75 size-3.5 shrink-0" />
            <T>This pull request changed. It comes back here once it is ready again.</T>
          </p>
        ) : null}
        <RequestFacts>
          <RequestFact label={<T>Title</T>}>{pullRequest.title}</RequestFact>
          <RequestFact label={<T>Review</T>}>
            {review === null ? <T>No review</T> : m(review.label)}
            {detail === null ? null : (
              <span className="text-nd-text-muted">
                {" · "}
                {unresolved === 0
                  ? gt`No unresolved comments`
                  : gt`${plural(
                      { count: unresolved },
                      {
                        one: part`${{ count: unresolved }} unresolved comment`,
                        other: part`${{ count: unresolved }} unresolved comments`,
                      },
                    )}`}
              </span>
            )}
          </RequestFact>
          <RequestFact label={<T>Changes</T>}>
            <span className="inline-flex flex-wrap items-center gap-x-2">
              {changedFiles === null
                ? null
                : gt`${plural(
                    { count: changedFiles },
                    {
                      one: part`${{ count: changedFiles }} file`,
                      other: part`${{ count: changedFiles }} files`,
                    },
                  )}`}
              <PullRequestDiffStat additions={state.additions} deletions={state.deletions} />
            </span>
          </RequestFact>
          <RequestFact label={<T>Branch</T>}>
            <T>
              <Var>
                <code className="font-mono text-xs">{pullRequest.headBranch}</code>
              </Var>{" "}
              into{" "}
              <Var>
                <code className="font-mono text-xs">{pullRequest.baseBranch}</code>
              </Var>
            </T>
          </RequestFact>
          {headSha === undefined ? null : (
            <RequestFact label={<T>Commit</T>}>
              <code className="font-mono text-xs">{headSha.slice(0, 7)}</code>
            </RequestFact>
          )}
        </RequestFacts>
        {state.botSummary === "" ? null : (
          <RequestLetter
            author={
              botName === null ? gt`Written by the agent` : gt`Written by ${{ name: botName }}`
            }
          >
            <p className="max-h-60 overflow-y-auto whitespace-pre-wrap">{state.botSummary}</p>
          </RequestLetter>
        )}
      </RequestCard>
      {ending}
      <RequestFooter>
        <RequestFooterSpace />
        <RequestButton onClick={(event) => openPrLink(event, `${pullRequest.url}/files`)}>
          <T>See the code</T>
        </RequestButton>
        {ending !== null || !props.canAccept ? null : (
          <AnswerButton
            variant="default"
            disabled={!canMerge}
            onAnswer={() => state.setConfirming(true)}
          >
            {state.actionPending ? (
              gt`Merging...`
            ) : (
              <T context="verb, merges a pull request">Merge</T>
            )}
          </AnswerButton>
        )}
      </RequestFooter>
      <AlertDialog open={state.confirming && ending === null} onOpenChange={state.setConfirming}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>
                Merge #<Var>{pullRequest.number}</Var>?
              </T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              {gt`“${{ title: pullRequest.title }}” merges ${{ head: pullRequest.headBranch }} into ${{ base: pullRequest.baseBranch }} using ${select(
                {
                  method: mergeMethod === "fast-forward" ? "fastForward" : (mergeMethod ?? "merge"),
                },
                {
                  merge: "a merge commit",
                  squash: "a squash merge",
                  rebase: "a rebase",
                  fastForward: "a fast-forward",
                  other: "a merge commit",
                },
              )}.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<RequestButton />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <AnswerButton
              variant="default"
              disabled={!canMerge}
              onAnswer={() => void state.merge()}
            >
              <T context="verb, merges a pull request">Merge</T>
            </AnswerButton>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
