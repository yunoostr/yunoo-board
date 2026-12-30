import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { useEnvironmentQuery } from "../../../state/query";
import {
  gitRepositoryTargetFromRoute,
  type GitRepositoryRouteParams,
} from "../../../state/thread-git-target";
import { useThreadSelection } from "../../../state/use-thread-selection";
import { useSelectedThreadGitActions } from "../../../state/use-selected-thread-git-actions";
import { useSelectedThreadGitState } from "../../../state/use-selected-thread-git-state";
import { useSelectedThreadWorktree } from "../../../state/use-selected-thread-worktree";
import { vcsEnvironment } from "../../../state/vcs";

export type GitCommitParams = {
  readonly environmentId: string;
  readonly threadId: string;
} & GitRepositoryRouteParams;

// The sheet unmounts on submit, but a reopened sheet needs to observe the action settling.
const retainedCommitDraftAtom = Atom.make<
  ReadonlyMap<
    string,
    {
      readonly refName: string | null;
      readonly excluded: ReadonlySet<string>;
      readonly commitMessage: string;
      readonly createdBranch: string | null | undefined;
    }
  >
>(new Map()).pipe(Atom.keepAlive);

/** The message and the files of a commit. What was written comes back if the commit fails. */
export function useGitCommitForm(params: GitCommitParams) {
  const repository = gitRepositoryTargetFromRoute(params);
  const gt = useGT();
  const navigation = useNavigation();
  const { selectedThread } = useThreadSelection();
  const threadWorktree = useSelectedThreadWorktree();
  const selectedThreadCwd = repository?.cwd ?? threadWorktree.selectedThreadCwd;
  const gitState = useSelectedThreadGitState(repository);
  const gitActions = useSelectedThreadGitActions(repository);
  const { canWriteSourceControl, canCreateFeatureBranch } = gitActions;

  const slimGitStatus = useEnvironmentQuery(
    selectedThread !== null && selectedThreadCwd !== null
      ? vcsEnvironment.status({
          environmentId: selectedThread.environmentId,
          input: { cwd: selectedThreadCwd },
        })
      : null,
  );
  const gitStatus = useEnvironmentQuery(
    selectedThread !== null && selectedThreadCwd !== null
      ? vcsEnvironment.status({
          environmentId: selectedThread.environmentId,
          input: { cwd: selectedThreadCwd, omitWorkingTreeFiles: false },
        })
      : null,
  );

  // Retained full-file status can lag behind slim status across the idle TTL after a branch change.
  const hasStaleBranchFullStatus =
    gitStatus.data !== null &&
    slimGitStatus.data !== null &&
    gitStatus.data.refName !== slimGitStatus.data.refName;
  const commitStatus = hasStaleBranchFullStatus
    ? slimGitStatus.data
    : (gitStatus.data ?? slimGitStatus.data);
  const hasFullFiles = commitStatus !== null && commitStatus.workingTree.filesOmitted !== true;
  const isAwaitingBranchFiles = hasStaleBranchFullStatus && !hasFullFiles;
  const rawFilesError = gitStatus.error ?? (!hasFullFiles ? slimGitStatus.error : null) ?? null;
  const isFilesLoading =
    (Boolean(gitStatus.isPending) && (!hasFullFiles || rawFilesError !== null)) ||
    (commitStatus !== null && !hasFullFiles && rawFilesError === null);
  const filesError = isFilesLoading ? null : rawFilesError;
  const hasCurrentFiles = hasFullFiles && rawFilesError === null;
  const isDefaultRef = commitStatus?.isDefaultRef ?? false;
  const allFiles = hasCurrentFiles ? commitStatus.workingTree.files : [];

  const selectionKey =
    selectedThread !== null && selectedThreadCwd !== null
      ? `${selectedThread.environmentId}\u0000${selectedThreadCwd}`
      : null;
  const retained = useAtomValue(retainedCommitDraftAtom, (entries) =>
    selectionKey === null ? undefined : entries.get(selectionKey),
  );
  const setRetainedCommitDraft = useAtomSet(retainedCommitDraftAtom);
  const [dialogCommitMessage, setDialogCommitMessage] = useState(retained?.commitMessage ?? "");
  const [excludedFiles, setExcludedFiles] = useState<ReadonlySet<string>>(
    retained?.excluded ?? new Set(),
  );
  const [previousRetained, setPreviousRetained] = useState(retained);
  if (previousRetained !== retained) {
    setPreviousRetained(retained);
    if (retained === undefined) {
      if (previousRetained?.excluded === excludedFiles) {
        setExcludedFiles(new Set());
      }
      if (previousRetained?.commitMessage === dialogCommitMessage) {
        setDialogCommitMessage("");
      }
    }
  }
  const [selectionBranch, setSelectionBranch] = useState(
    retained !== undefined ? retained.refName : (commitStatus?.refName ?? null),
  );
  const [consumedTransfer, setConsumedTransfer] = useState<typeof retained>();
  const createdBranch =
    retained !== consumedTransfer && retained?.refName === selectionBranch
      ? retained.createdBranch
      : undefined;
  const busy = gitState.gitOperationLabel !== null || createdBranch === null;
  if (
    !isAwaitingBranchFiles &&
    commitStatus &&
    selectionBranch !== commitStatus.refName &&
    createdBranch !== null
  ) {
    setSelectionBranch(commitStatus.refName);
    setConsumedTransfer(retained);
    if (createdBranch !== commitStatus.refName) {
      setExcludedFiles(new Set());
    }
  }

  const selectedFiles = allFiles.filter((file) => !excludedFiles.has(file.path));
  const allSelected = selectedFiles.length === allFiles.length;
  const noneSelected = selectedFiles.length === 0;
  const selectedInsertions = selectedFiles.reduce((sum, file) => sum + file.insertions, 0);
  const selectedDeletions = selectedFiles.reduce((sum, file) => sum + file.deletions, 0);

  const runCommitAction = async (featureBranch: boolean) => {
    if (
      !canWriteSourceControl ||
      (featureBranch && !canCreateFeatureBranch) ||
      !hasCurrentFiles ||
      noneSelected ||
      busy
    )
      return;
    const commitMessage = dialogCommitMessage.trim();
    const submitted = {
      refName: selectionBranch,
      excluded: excludedFiles,
      commitMessage: dialogCommitMessage,
      createdBranch: featureBranch ? null : createdBranch,
    };
    if (selectionKey !== null) {
      setRetainedCommitDraft((entries) => new Map(entries).set(selectionKey, submitted));
    }
    navigation.goBack();
    let checkedOutBranch: string | undefined;
    const result = await gitActions.onRunSelectedThreadGitAction({
      action: "commit",
      featureBranch,
      ...(commitMessage ? { commitMessage } : {}),
      ...(commitStatus?.refName ? { expectedBranch: commitStatus.refName } : {}),
      ...(excludedFiles.size > 0 ? { filePaths: selectedFiles.map((file) => file.path) } : {}),
      onProgress: (event) => {
        if (event.kind === "action_failed") checkedOutBranch = event.createdBranch;
      },
    });
    if (selectionKey !== null) {
      setRetainedCommitDraft((entries) => {
        if (entries.get(selectionKey) !== submitted) return entries;
        const next = new Map(entries);
        if (result?.commit.status === "created") {
          next.delete(selectionKey);
        } else {
          next.set(selectionKey, {
            ...submitted,
            createdBranch: checkedOutBranch ?? createdBranch,
          });
        }
        return next;
      });
    }
  };

  return {
    subtitle: [
      repository?.name,
      commitStatus !== null ? (commitStatus.refName ?? gt`(detached HEAD)`) : null,
    ]
      .filter(Boolean)
      .join(" · "),
    isDefaultRef,
    commitMessage: dialogCommitMessage,
    setCommitMessage: setDialogCommitMessage,
    allFiles,
    selectedCount: selectedFiles.length,
    selectedInsertions,
    selectedDeletions,
    allSelected,
    hasCurrentFiles,
    isFilesLoading,
    filesError,
    isIncluded: (path: string) => !excludedFiles.has(path),
    toggleFile: (path: string) =>
      setExcludedFiles((current) => {
        const next = new Set(current);
        if (next.has(path)) next.delete(path);
        else next.add(path);
        return next;
      }),
    toggleAll: () =>
      setExcludedFiles(
        allSelected ? new Set([...excludedFiles, ...allFiles.map((file) => file.path)]) : new Set(),
      ),
    retryFiles: () => {
      gitStatus.refresh();
      if (slimGitStatus.error !== null) slimGitStatus.refresh();
    },
    canCommit: canWriteSourceControl && !noneSelected && !busy,
    canCommitOnNewBranch: canWriteSourceControl && canCreateFeatureBranch && !noneSelected && !busy,
    runCommitAction,
  };
}
