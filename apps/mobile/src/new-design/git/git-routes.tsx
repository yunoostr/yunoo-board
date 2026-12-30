import type { StaticScreenProps } from "@react-navigation/native";

import { GitBranchesSheet } from "../../features/threads/git/GitBranchesSheet";
import { GitCommitSheet } from "../../features/threads/git/GitCommitSheet";
import { GitConfirmSheet } from "../../features/threads/git/GitConfirmSheet";
import { GitOverviewSheet } from "../../features/threads/git/GitOverviewSheet";
import type { GitCommitParams } from "../../features/threads/git/useGitCommitForm";
import type { GitConfirmParams } from "../../features/threads/git/useGitConfirm";
import type { GitOverviewParams } from "../../features/threads/git/useGitOverview";
import { useNewFrame } from "../frame/new-frame-context";
import {
  NdGitBranchesSheet,
  NdGitCommitSheet,
  NdGitConfirmSheet,
  NdGitOverviewSheet,
} from "./GitSheets";

// The Git sheets of the design that is on.

export function GitOverviewRoute(props: StaticScreenProps<GitOverviewParams>) {
  return useNewFrame() ? (
    <NdGitOverviewSheet params={props.route.params} />
  ) : (
    <GitOverviewSheet {...props} />
  );
}

export function GitCommitRoute(props: StaticScreenProps<GitCommitParams>) {
  return useNewFrame() ? (
    <NdGitCommitSheet params={props.route.params} />
  ) : (
    <GitCommitSheet {...props} />
  );
}

export function GitBranchesRoute(
  props: StaticScreenProps<{ readonly environmentId: string; readonly threadId: string }>,
) {
  return useNewFrame() ? <NdGitBranchesSheet /> : <GitBranchesSheet {...props} />;
}

export function GitConfirmRoute(props: StaticScreenProps<GitConfirmParams>) {
  return useNewFrame() ? (
    <NdGitConfirmSheet params={props.route.params} />
  ) : (
    <GitConfirmSheet {...props} />
  );
}
