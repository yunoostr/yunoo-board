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
import { inboxEnvironment } from "~/state/inbox";
import { useAtomCommand } from "~/state/use-atom-command";
import { useUiStateStore } from "~/uiStateStore";
import {
  allowedPullRequestMergeMethods,
  classifyPullRequestChecks,
  describePullRequestChecks,
  resolvePullRequestMergeMethod,
  resolveThreadPanelPullRequestAction,
} from "../pullRequest/pullRequestDetail.logic";
import {
  PullRequestCheckStatusIcon,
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
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";

type NotReadyReason = "merged" | "closed" | "draft" | "conflict" | "failing" | "pending" | "denied";

function notReadyReason(detail: PullRequestDetail): NotReadyReason | null {
  if (resolveThreadPanelPullRequestAction(detail) === "merge") return null;
  if (detail.state === "merged") return "merged";
  if (detail.state === "closed") return "closed";
  if (detail.isDraft) return "draft";
  if (detail.mergeability === "conflicting") return "conflict";
  const checks = classifyPullRequestChecks(detail.checks);
  if (checks === "failing") return "failing";
  if (checks === "pending") return "pending";
  return "denied";
}

function NotReadyMessage({ reason, baseBranch }: { reason: NotReadyReason; baseBranch: string }) {
  switch (reason) {
    case "merged":
      return <T>This pull request is already merged.</T>;
    case "closed":
      return <T>This pull request was closed without merging.</T>;
    case "draft":
      return <T>This pull request is back to draft.</T>;
    case "conflict":
      return (
        <T>
          This pull request conflicts with <Var>{baseBranch}</Var>.
        </T>
      );
    case "failing":
      return <T>A check failed, so this pull request is no longer ready to merge.</T>;
    case "pending":
      return <T>Checks are running again. Merge opens once they pass.</T>;
    case "denied":
      return <T>You cannot merge this pull request from here.</T>;
  }
}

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

export function InboxPullRequestDetail(props: {
  item: InboxPullRequestReadyItem;
  environmentId: EnvironmentId;
  bot: Bot | undefined;
}) {
  const { item, environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const reference = internPullRequestReference(
    pullRequestPanelReference({ ...item.pullRequest, projectId: item.projectId }),
  );
  const { detail, detailQuery } = usePullRequestDetail(environmentId, reference, null);
  const threadRef = scopeThreadRef(environmentId, item.threadId);
  const lastReply = useQuietThreadVisibleTurnItems(threadRef).findLast(
    (entry) => entry.item.type === "assistant_message",
  );
  const botSummary = (useAssistantMessageText(threadRef, lastReply?.item.id) ?? "").trim();
  const markDone = useAtomCommand(inboxEnvironment.markDone);
  const openPrLink = useOpenPrLink();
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
  const [armedHead, setArmedHead] = useState<string>();
  const setDone = (done: boolean) => markDone({ environmentId, input: { ids: [item.id], done } });
  const { actionPending, perform } = usePullRequestActionRunner({
    environmentId,
    reference,
    headSha: armedHead,
    terminology: sourceControlClients.get(detail?.provider).changeRequest,
    // The runner reads the pull request again right before merging; this refuses a stale ready.
    resolveMergeMethod: (fresh) => {
      if (notReadyReason(fresh) !== null) {
        throw new Error(m("This pull request is no longer ready to merge."));
      }
      return mergeMethodFor(fresh);
    },
    onFailure: () => {
      void setDone(false);
      detailQuery.refresh();
    },
  });

  const reason = detail === null ? null : notReadyReason(detail);
  const canMerge = detail !== null && reason === null && !actionPending;
  const mergeMethod = detail === null ? null : mergeMethodFor(detail);
  const pullRequest = item.pullRequest;
  const changedFiles = detail?.changedFiles ?? pullRequest.changedFiles;
  const additions = detail?.additions ?? pullRequest.additions ?? 0;
  const deletions = detail?.deletions ?? pullRequest.deletions ?? 0;
  const unresolved =
    detail === null
      ? 0
      : pullRequestConversationThreads(detail).filter((thread) => !thread.isResolved).length;
  const review =
    pullRequest.reviewDecision === null
      ? null
      : reviewDecisionPresentation(pullRequest.reviewDecision);
  const checks = detail?.checks ?? [];
  const checksState = classifyPullRequestChecks(checks);

  const merge = async () => {
    setConfirming(false);
    // Done first: the server drops a merged pull request from the inbox unless it is already done.
    const marked = await setDone(true);
    if (marked._tag === "Failure") return;
    await perform("merge");
  };

  return (
    <>
      {reason === null || detail === null ? null : (
        <Alert variant={reason === "merged" ? "info" : "warning"}>
          <TriangleAlertIcon />
          <AlertDescription>
            <NotReadyMessage reason={reason} baseBranch={detail.baseBranch} />
          </AlertDescription>
        </Alert>
      )}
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
            label={<T>Checks</T>}
            hint={checks.map((check) => check.name).join(", ") || undefined}
            value={
              detail === null ? null : (
                <>
                  {checksState === "none" ? null : (
                    <PullRequestCheckStatusIcon
                      status={
                        checksState === "failing"
                          ? "failure"
                          : checksState === "pending"
                            ? "pending"
                            : "success"
                      }
                    />
                  )}
                  <span>{describePullRequestChecks(checks, m)}</span>
                </>
              )
            }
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
      <div className="flex justify-end gap-2">
        <Button
          variant="outline"
          onClick={(event) => openPrLink(event, `${pullRequest.url}/files`)}
        >
          <T>Open diff</T>
        </Button>
        <Button
          disabled={!canMerge}
          onClick={() => {
            setArmedHead(detail?.headSha);
            setConfirming(true);
          }}
        >
          <PullRequestGlyph.merged aria-hidden />
          {actionPending ? gt`Merging...` : gt({ context: "verb, merges a pull request" })`Merge`}
        </Button>
      </div>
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
