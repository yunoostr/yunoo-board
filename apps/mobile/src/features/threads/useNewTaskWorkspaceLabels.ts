import { useMessages } from "gt-react-native";

import {
  resolveNewTaskBranchLabel,
  resolveNewTaskWorkspaceLabel,
} from "./new-task-context-presentation";
import { useNewTaskFlow } from "./new-task-flow-provider";
import { resolveProjectThreadCreationBranch } from "./projectThreadCreationValidation";

/** What the open draft says of the branch and the checkout its thread will start in. */
export function useNewTaskWorkspaceLabels() {
  const m = useMessages();
  const flow = useNewTaskFlow();
  const { workspaceMode, selectedBranchName } = flow;
  const availableCurrentBranchName =
    flow.availableBranches.find((branch) => branch.current)?.name ??
    flow.availableBranches.find((branch) => branch.isDefault)?.name ??
    null;
  const branchName = resolveProjectThreadCreationBranch({
    workspaceMode,
    selectedBranch:
      selectedBranchName ?? (workspaceMode === "worktree" ? availableCurrentBranchName : null),
    currentCheckoutBranch: flow.currentCheckoutBranchName,
  });
  return {
    branchLabel: resolveNewTaskBranchLabel(
      {
        branchName,
        startFromOrigin: flow.startFromOrigin,
        workspaceMode,
        pullRequestReference: flow.pullRequestReference,
      },
      m,
    ),
    workspaceLabel: resolveNewTaskWorkspaceLabel(
      { workspaceMode, worktreePath: flow.selectedWorktreePath },
      m,
    ),
  };
}
