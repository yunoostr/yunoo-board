import {
  resolveDefaultBranchActionDialogCopy,
  type DefaultBranchConfirmableAction,
} from "@yunoo/client-runtime/state/vcs";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { resolveAutoFeatureBranchName } from "@yunoo/shared/git";
import { useMessages } from "gt-react-native";
import { useCallback, useMemo } from "react";

import { useSelectedThreadGitActions } from "../../../state/use-selected-thread-git-actions";
import { useSelectedThreadWorktree } from "../../../state/use-selected-thread-worktree";
import { useThreadSelection } from "../../../state/use-thread-selection";
import { useEnvironmentQuery } from "../../../state/query";
import {
  gitRepositoryTargetFromRoute,
  type GitRepositoryRouteParams,
} from "../../../state/thread-git-target";
import { vcsEnvironment } from "../../../state/vcs";
import { useReturnToThread } from "../thread-inspector-navigation";

export type GitConfirmParams = {
  readonly environmentId: string;
  readonly threadId: string;
  readonly confirmAction?: string;
} & GitRepositoryRouteParams;

const CONFIRMABLE_ACTIONS: ReadonlyArray<DefaultBranchConfirmableAction> = [
  "push",
  "create_pr",
  "commit_push",
  "commit_push_pr",
];

/** What pushing from the default branch asks, and what its two answers do. */
export function useGitConfirm(params: GitConfirmParams) {
  const messages = useMessages();
  const returnToThread = useReturnToThread();
  const repository = gitRepositoryTargetFromRoute(params);
  const gitActions = useSelectedThreadGitActions(repository);
  const { canWriteSourceControl, canCreateFeatureBranch } = gitActions;
  const { selectedThread, selectedThreadProject } = useThreadSelection();
  const threadWorktree = useSelectedThreadWorktree();
  const selectedThreadCwd = repository?.cwd ?? threadWorktree.selectedThreadCwd;
  // The Git controls that opened this sheet already hold the checkout's status subscription.
  const gitStatus = useEnvironmentQuery(
    selectedThread !== null && selectedThreadCwd !== null
      ? vcsEnvironment.status({
          environmentId: selectedThread.environmentId,
          input: { cwd: selectedThreadCwd },
        })
      : null,
  );
  const terminology = sourceControlClients.get(
    repository === undefined
      ? selectedThreadProject?.repositoryIdentity?.provider
      : gitStatus.data?.sourceControlProvider?.kind,
  ).changeRequest;

  // The route only names the action; what the sheet says about it comes from the checkout.
  const confirmAction = CONFIRMABLE_ACTIONS.find((action) => action === params.confirmAction);
  const branchName = gitStatus.data?.refName ?? null;
  const includesCommit = confirmAction === "commit_push" || confirmAction === "commit_push_pr";
  const environmentId = params.environmentId ?? "";
  const threadId = params.threadId ?? "";

  const copy = useMemo(
    () =>
      confirmAction && branchName
        ? resolveDefaultBranchActionDialogCopy(
            {
              action: confirmAction,
              branchName,
              includesCommit,
              terminology,
            },
            messages,
          )
        : null,
    [branchName, confirmAction, includesCommit, messages, terminology],
  );

  const continuePendingAction = async () => {
    if (!canWriteSourceControl || !confirmAction || !copy || !branchName) return;
    returnToThread({ environmentId, threadId });
    await gitActions.onRunSelectedThreadGitAction({
      action: confirmAction,
      expectedBranch: branchName,
    });
  };

  const movePendingActionToFeatureBranch = useCallback(async () => {
    if (!canCreateFeatureBranch || !confirmAction || !copy) return;
    returnToThread({ environmentId, threadId });

    if (includesCommit) {
      await gitActions.onRunSelectedThreadGitAction({ action: confirmAction, featureBranch: true });
      return;
    }

    const branches = await gitActions.refreshSelectedThreadBranches();
    if (branches === null) return;
    const newBranchName = resolveAutoFeatureBranchName(branches.map((branch) => branch.name));
    const created = await gitActions.onCreateSelectedThreadBranch(newBranchName);
    if (created === null) return;
    await gitActions.onRunSelectedThreadGitAction({ action: confirmAction });
  }, [
    canCreateFeatureBranch,
    confirmAction,
    copy,
    gitActions,
    includesCommit,
    returnToThread,
    environmentId,
    threadId,
  ]);

  return {
    copy,
    canContinue: canWriteSourceControl && copy !== null,
    canMoveToFeatureBranch: canCreateFeatureBranch && copy !== null,
    continuePendingAction,
    movePendingActionToFeatureBranch,
  };
}
