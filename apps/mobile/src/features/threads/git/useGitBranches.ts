import { trimAsciiWhitespace } from "@yunoo/contracts";
import { sanitizeFeatureBranchName } from "@yunoo/shared/git";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { useEnvironmentQuery } from "../../../state/query";
import { usePaginatedBranches } from "../../../state/queries";
import { useThreadSelection } from "../../../state/use-thread-selection";
import { useSelectedThreadGitActions } from "../../../state/use-selected-thread-git-actions";
import { useSelectedThreadGitState } from "../../../state/use-selected-thread-git-state";
import { useSelectedThreadWorktree } from "../../../state/use-selected-thread-worktree";
import { vcsEnvironment } from "../../../state/vcs";
import { useRefreshBranchesOnFocus } from "../use-refresh-branches-on-focus";

/** The branches of the selected thread, and what makes or checks out one. */
export function useGitBranches() {
  const gt = useGT();
  const navigation = useNavigation();
  const { selectedThread } = useThreadSelection();
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  useRefreshBranchesOnFocus(selectedThread?.environmentId, selectedThreadCwd);
  const gitState = useSelectedThreadGitState();
  const gitActions = useSelectedThreadGitActions();
  const { canChangeThreadBranch } = gitActions;

  const gitStatus = useEnvironmentQuery(
    selectedThread !== null && selectedThreadCwd !== null
      ? vcsEnvironment.branch({
          environmentId: selectedThread.environmentId,
          input: { cwd: selectedThreadCwd },
        })
      : null,
  );

  const currentBranch = gitStatus.data?.refName ?? selectedThread?.branch ?? null;
  const currentWorktreePath = selectedThreadCwd;
  const branchPages = usePaginatedBranches({
    environmentId: selectedThread?.environmentId ?? null,
    cwd: selectedThreadCwd,
    query: null,
    refKind: "local",
  });
  // The saved first page shows until the live pages answer, including offline.
  // Servers older than refKind return remote refs too.
  const availableBranches =
    branchPages.data === null
      ? gitState.selectedThreadBranches
      : branchPages.refs.filter((branch) => !branch.isRemote);
  // Live ref pages stay waiting for changes, so only an unanswered first page is loading.
  const branchesLoading =
    branchPages.data === null && branchPages.isPending && availableBranches.length === 0;
  const busy = gitState.gitOperationLabel !== null;

  const [newBranchName, setNewBranchName] = useState("");
  const [worktreeBaseBranchOverride, setWorktreeBaseBranchOverride] = useState<string | null>(null);
  const worktreeBaseBranch =
    worktreeBaseBranchOverride ?? (currentBranch === null ? "main" : currentBranch);
  const baseBranch = trimAsciiWhitespace(worktreeBaseBranch);
  const [worktreeBranchName, setWorktreeBranchName] = useState("");

  const isThisCheckout = (branch: (typeof availableBranches)[number]) =>
    branch.current || branch.worktreePath === currentWorktreePath;
  const disabledExistingBranchNames: Array<string> = [];
  for (const branch of availableBranches) {
    if (branch.worktreePath !== null && !isThisCheckout(branch)) {
      disabledExistingBranchNames.push(branch.name);
    }
  }
  const disabledExistingBranches = new Set(disabledExistingBranchNames);

  return {
    newBranchName,
    setNewBranchName,
    canCreateBranch: canChangeThreadBranch && !busy && newBranchName.trim().length > 0,
    createBranch: () => {
      const branch = sanitizeFeatureBranchName(newBranchName.trim());
      if (branch.length === 0) return;
      void gitActions.onCreateSelectedThreadBranch(branch).then((result) => {
        if (result === null || !navigation.isFocused()) return;
        setNewBranchName("");
        navigation.goBack();
      });
    },
    worktreeBaseBranch,
    setWorktreeBaseBranch: setWorktreeBaseBranchOverride,
    worktreeBranchName,
    setWorktreeBranchName,
    canCreateWorktree:
      canChangeThreadBranch &&
      !busy &&
      baseBranch.length > 0 &&
      worktreeBranchName.trim().length > 0,
    createWorktree: () => {
      const newBranch = worktreeBranchName.trim();
      if (baseBranch.length === 0 || newBranch.length === 0) return;
      void gitActions.onCreateSelectedThreadWorktree({ baseBranch, newBranch }).then((result) => {
        if (result === null || !navigation.isFocused()) return;
        setWorktreeBranchName("");
        navigation.goBack();
      });
    },
    branches: availableBranches.map((branch) => ({
      name: branch.name,
      current: branch.current,
      description: branch.worktreePath
        ? isThisCheckout(branch)
          ? gt`Checked out in this thread`
          : gt`Checked out in another worktree`
        : branch.isDefault
          ? gt`Default branch`
          : gt`Local branch`,
      disabled: !canChangeThreadBranch || busy || disabledExistingBranches.has(branch.name),
      checkout: () => {
        void gitActions.onCheckoutSelectedThreadBranch(branch.name).then((result) => {
          if (result === null || !navigation.isFocused()) return;
          navigation.goBack();
        });
      },
    })),
    /** Why no branch is listed. */
    emptyNote: branchesLoading
      ? gt`Loading branches...`
      : availableBranches.length === 0
        ? gt`No local branches found.`
        : undefined,
    hasMore: branchPages.data?.nextCursor != null,
    isLoadingMore: branchPages.isFetchingNextPage,
    loadMore: branchPages.loadNext,
  };
}
