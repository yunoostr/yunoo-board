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
export const isOutsidePullRequestBranch = Effect.fn("isOutsidePullRequestBranch")(function* <E>(
  git: { readonly readConfigValue: (cwd: string, key: string) => Effect.Effect<string | null, E> },
  cwd: string,
  branch: string,
) {
  const source = yield* git.readConfigValue(cwd, pullRequestSourceKey(branch));
  // Branches opened before the source was recorded, or recreated since, only have their name.
  return source === null ? isPullRequestWorktreeLocalBranchName(branch) : source !== "repository";
});

/**
 * Whether the branch checked out in `cwd` holds an outside pull request. `git branch -m` moves the
 * checkout before the branch's config, so "no" takes two reads in a row that agree on the branch.
 * A detached checkout or a folder outside Git has no branch a pull request was opened on.
 */
export const holdsOutsidePullRequest = Effect.fn("holdsOutsidePullRequest")(function* <E>(
  git: {
    readonly readConfigValue: (cwd: string, key: string) => Effect.Effect<string | null, E>;
    readonly readCurrentBranch: (cwd: string) => Effect.Effect<string | null, E>;
  },
  cwd: string,
) {
  let previous: string | null = null;
  while (true) {
    const branch: string | null = yield* git.readCurrentBranch(cwd);
    if (branch === null) return false;
    if (yield* isOutsidePullRequestBranch(git, cwd, branch)) return true;
    if (branch === previous) return false;
    previous = branch;
  }
});

/** Whether work that starts from any of `revisions` in `cwd` starts from an outside pull request. */
export const startsFromOutsidePullRequest = Effect.fn("startsFromOutsidePullRequest")(function* (
  git: Pick<GitVcsDriver.GitVcsDriver["Service"], "readConfigValue" | "readCurrentBranch">,
  cwd: string,
  revisions: ReadonlyArray<string | null | undefined>,
) {
  for (const revision of new Set(revisions)) {
    if (revision == null) continue;
    const outside =
      revision === "HEAD" || revision === "@"
        ? holdsOutsidePullRequest(git, cwd)
        : isOutsidePullRequestBranch(git, cwd, revision.replace(/^(?:refs\/)?heads\//u, ""));
    if (yield* outside) return true;
  }
  return false;
});
