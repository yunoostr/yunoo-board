import * as Effect from "effect/Effect";

import type * as GitVcsDriver from "./GitVcsDriver.ts";

/** Says whether a pull request's branch holds the repository's own code or someone else's. */
export type PullRequestSource = "repository" | "outside";

// On the branch: it follows a rename and leaves with the branch, and a recreated worktree still has it.
export const pullRequestSourceKey = (branch: string) =>
  `branch.${branch}.yunoo-pull-request-source`;

// Both names `resolvePullRequestWorktreeLocalBranchName` gives a fork pull request's branch.
export function isPullRequestWorktreeLocalBranchName(branch: string): boolean {
  return /^yunoo[/-]pr-\d+[/-]/u.test(branch);
}

/**
 * Whether `branch` was opened from a pull request that is not known to come from the repository
 * itself. Nothing runs in its checkout without being asked: no setup or settle script, no Git hook.
 */
export const isOutsidePullRequestBranch = Effect.fn("isOutsidePullRequestBranch")(function* (
  git: Pick<GitVcsDriver.GitVcsDriver["Service"], "readConfigValue">,
  cwd: string,
  branch: string,
) {
  const source = yield* git.readConfigValue(cwd, pullRequestSourceKey(branch));
  // Branches opened before the source was recorded, or recreated since, only have their name.
  return source === null ? isPullRequestWorktreeLocalBranchName(branch) : source !== "repository";
});
