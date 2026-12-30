import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import {
  type Bot,
  type EnvironmentId,
  type InboxPullRequestReadyItem,
  type PullRequestDetail,
  pullRequestConversationThreads,
} from "@yunoo/contracts";
import { T, Var, part, plural, select, useGT, useMessages } from "gt-react";
import { GitBranchIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useOpenPrLink } from "~/lib/openPullRequestLink";
import { cn } from "~/lib/utils";
import { useAssistantMessageText, useQuietThreadVisibleTurnItems } from "~/state/entities";
import { useUiStateStore } from "~/uiStateStore";
import {
  allowedPullRequestMergeMethods,
  resolvePullRequestMergeMethod,
} from "../pullRequest/pullRequestDetail.logic";
import {
  PullRequestDiffStat,
  reviewDecisionPresentation,
} from "../pullRequest/pullRequestPresentation";
import {
  usePullRequestActionRunner,
  usePullRequestDefaultMergeMethodResolver,
} from "../pullRequest/usePullRequestActions";
import {
  internPullRequestReference,
  pullRequestPanelReference,
  usePullRequestDetail,
} from "../pullRequest/usePullRequestDetail";
import { Alert, AlertDescription } from "../ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { InboxActions } from "./InboxActions";

function Row(props: { label: ReactNode; hint?: ReactNode; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="min-w-0">
        <p className="font-medium">{props.label}</p>
        {props.hint === undefined ? null : (
          <p className="truncate text-xs text-muted-foreground">{props.hint}</p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1.5 text-sm">{props.value}</div>
    </div>
  );
}

/** A ready pull request as its host has it now, and its merge. Both designs use it. */
export function useInboxPullRequest(props: {
  readonly item: InboxPullRequestReadyItem;
  readonly environmentId: EnvironmentId;
}) {
  const { item, environmentId } = props;
  const reference = internPullRequestReference(
    pullRequestPanelReference({ ...item.pullRequest, projectId: item.projectId }),
  );
  const { detail, detailQuery } = usePullRequestDetail(environmentId, reference, null);
  const threadRef = scopeThreadRef(environmentId, item.threadId);
  const lastReply = useQuietThreadVisibleTurnItems(threadRef).findLast(
    (entry) => entry.item.type === "assistant_message",
  );
  const botSummary = (useAssistantMessageText(threadRef, lastReply?.item.id) ?? "").trim();
  const lastSelectedMergeMethod = useUiStateStore((state) => state.pullRequestMergeMethod);
  const resolveProjectDefaultMergeMethod = usePullRequestDefaultMergeMethodResolver(
    environmentId,
    item.projectId,
  );
  const mergeMethodFor = (pullRequest: PullRequestDetail) =>
    resolvePullRequestMergeMethod(
      allowedPullRequestMergeMethods(pullRequest),
      null,
      resolveProjectDefaultMergeMethod(),
      lastSelectedMergeMethod,
    );
  const [confirming, setConfirming] = useState(false);
  // The head the server refused; the alert holds only while the item still lists that head.
  const [changedFor, setChangedFor] = useState<string>();
  const { actionPending, perform } = usePullRequestActionRunner({
    environmentId,
    reference,
    headSha: item.pullRequest.headSha ?? detail?.headSha,
    terminology: sourceControlClients.get(detail?.provider).changeRequest,
    resolveMergeMethod: mergeMethodFor,
    onFailure: (_action, failure) => {
      // The server refuses a merge when the head moved since the item was listed.
      if (failure.headMoved) setChangedFor(item.pullRequest.headSha ?? "");
      detailQuery.refresh();
    },
  });

  const changed = changedFor !== undefined && changedFor === (item.pullRequest.headSha ?? "");
  // Not a ready rule: a pull request that is closed, merged or a draft cannot be merged at all.
  const mergeable = detail !== null && detail.state === "open" && !detail.isDraft;
  const canMerge = mergeable && !changed && !actionPending;
  const mergeMethod = detail === null ? null : mergeMethodFor(detail);
  const pullRequest = item.pullRequest;
  const changedFiles = detail?.changedFiles ?? pullRequest.changedFiles;
  const additions = detail?.additions ?? pullRequest.additions ?? 0;
  const deletions = detail?.deletions ?? pullRequest.deletions ?? 0;
  const unresolved =
    detail === null
      ? 0
      : pullRequestConversationThreads(detail).filter((thread) => !thread.isResolved).length;

  const merge = async () => {
    setConfirming(false);
    await perform("merge");
  };

  return {
    actionPending,
    additions,
    botSummary,
    canMerge,
    changed,
    changedFiles,
    confirming,
    deletions,
    detail,
    merge,
    mergeMethod,
    setConfirming,
    unresolved,
  };
}

export function InboxPullRequestDetail(props: {
  item: InboxPullRequestReadyItem;
  environmentId: EnvironmentId;
  bot: Bot | undefined;
  primaryLabel: string | null;
}) {
  const { item } = props;
  const { pullRequest } = item;
  const gt = useGT();
  const m = useMessages();
  const openPrLink = useOpenPrLink();
  const {
    actionPending,
    additions,
    botSummary,
    canMerge,
    changed,
    changedFiles,
    confirming,
    deletions,
    detail,
    merge,
    mergeMethod,
    setConfirming,
    unresolved,
  } = useInboxPullRequest(props);
  const review =
    pullRequest.reviewDecision === null
      ? null
      : reviewDecisionPresentation(pullRequest.reviewDecision);

  const startMerge = () => setConfirming(true);

  return (
    <>
      {changed ? (
        <Alert variant="warning">
          <TriangleAlertIcon />
          <AlertDescription>
            <T>This pull request changed. It comes back here once it is ready again.</T>
          </AlertDescription>
        </Alert>
      ) : null}
      <section className="flex flex-col gap-2">
        <h3 className="px-1 font-semibold">
          <T>
            Pull request #<Var>{pullRequest.number}</Var>
          </T>
        </h3>
        <div className="divide-y rounded-xl border bg-card text-sm">
          <Row
            label={<T>Title</T>}
            value={<span className="font-medium">{pullRequest.title}</span>}
          />
          <Row
            label={<T>Review</T>}
            hint={
              detail === null
                ? undefined
                : unresolved === 0
                  ? gt`No unresolved comments`
                  : gt`${plural(
                      { count: unresolved },
                      {
                        one: part`${{ count: unresolved }} unresolved comment`,
                        other: part`${{ count: unresolved }} unresolved comments`,
                      },
                    )}`
            }
            value={
              review === null ? (
                <span className="text-muted-foreground">
                  <T>No review</T>
                </span>
              ) : (
                <>
                  <review.Icon aria-hidden className={cn("size-3.5", review.toneClassName)} />
                  <span>{m(review.label)}</span>
                </>
              )
            }
          />
          <Row
            label={<T>Changes</T>}
            hint={
              changedFiles === null
                ? undefined
                : gt`${plural(
                    { count: changedFiles },
                    {
                      one: part`${{ count: changedFiles }} file`,
                      other: part`${{ count: changedFiles }} files`,
                    },
                  )}`
            }
            value={<PullRequestDiffStat additions={additions} deletions={deletions} />}
          />
          <Row
            label={<T>Branch</T>}
            value={
              <>
                <GitBranchIcon aria-hidden className="size-3.5 text-muted-foreground" />
                <T>
                  <Var>{pullRequest.headBranch}</Var> into <Var>{pullRequest.baseBranch}</Var>
                </T>
              </>
            }
          />
        </div>
      </section>
      {botSummary === "" ? null : (
        <section className="flex flex-col gap-2">
          <h3 className="px-1 font-semibold">
            {props.bot === undefined ? (
              <T>Summary from the bot</T>
            ) : (
              <T>
                Summary from <Var>{props.bot.name}</Var>
              </T>
            )}
          </h3>
          <p className="line-clamp-6 rounded-xl border bg-card px-4 py-3 text-sm whitespace-pre-wrap">
            {botSummary}
          </p>
        </section>
      )}
      <InboxActions
        primary={
          props.primaryLabel === null
            ? null
            : { label: actionPending ? gt`Merging...` : props.primaryLabel, onPress: startMerge }
        }
        extra={
          <Button
            variant="outline"
            onClick={(event) => openPrLink(event, `${pullRequest.url}/files`)}
          >
            <T>Open diff</T>
          </Button>
        }
        disabled={!canMerge}
        error={null}
      />
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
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
            <AlertDialogClose render={<Button variant="outline" size="sm" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button size="sm" disabled={!canMerge} onClick={() => void merge()}>
              <T context="verb, merges a pull request">Merge</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
