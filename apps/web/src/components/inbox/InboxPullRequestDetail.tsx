import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import {
  type EnvironmentId,
  type InboxPullRequestReadyItem,
  type PullRequestDetail,
  pullRequestConversationThreads,
} from "@yunoo/contracts";
import { useState } from "react";

import { useAssistantMessageText, useQuietThreadVisibleTurnItems } from "~/state/entities";
import { useUiStateStore } from "~/uiStateStore";
import {
  allowedPullRequestMergeMethods,
  resolvePullRequestMergeMethod,
} from "../pullRequest/pullRequestDetail.logic";
import {
  usePullRequestActionRunner,
  usePullRequestDefaultMergeMethodResolver,
} from "../pullRequest/usePullRequestActions";
import {
  internPullRequestReference,
  pullRequestPanelReference,
  usePullRequestDetail,
} from "../pullRequest/usePullRequestDetail";

/** A ready pull request as its host has it now, and its merge. */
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
