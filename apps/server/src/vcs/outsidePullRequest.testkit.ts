import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import * as GitVcsDriver from "./GitVcsDriver.ts";
import { isOutsidePullRequestBranch } from "./outsidePullRequest.ts";

/** The bases a thread can start from in `makePullRequestSourceRepository`'s repository. */
export const pullRequestSourceBases = [
  { baseRef: "review", isOutside: true },
  { baseRef: "own", isOutside: false },
] as const;

/**
 * A repository on `main` whose `review` branch holds a fork's pull request and whose `own` branch
 * follows `origin`. Both remotes are one commit ahead, and a checkout's hook leaves `hook-ran`.
 */
export const makePullRequestSourceRepository = Effect.fn("makePullRequestSourceRepository")(
  function* (cwd: string) {
    const fileSystem = yield* FileSystem.FileSystem;
    const driver = yield* GitVcsDriver.GitVcsDriver;
    const git = (at: string, ...args: ReadonlyArray<string>) =>
      driver
        .execute({ operation: "pull-request-source-test", cwd: at, args })
        .pipe(Effect.map((result) => result.stdout.trim()));
    const remotes = yield* fileSystem.makeTempDirectoryScoped({ prefix: "yunoo-pr-source-" });
    yield* fileSystem.makeDirectory(cwd, { recursive: true });
    yield* git(cwd, "init", "-b", "main");
    yield* git(cwd, "config", "user.name", "Test");
    yield* git(cwd, "config", "user.email", "test@example.test");
    yield* git(cwd, "commit", "--allow-empty", "-m", "initial");
    for (const [remote, branch] of [
      ["octocat", "review"],
      ["origin", "own"],
    ] as const) {
      yield* git(cwd, "init", "--bare", `${remotes}/${remote}.git`);
      yield* git(cwd, "remote", "add", remote, `${remotes}/${remote}.git`);
      yield* git(cwd, "push", remote, "main");
      yield* git(cwd, "checkout", "-b", branch);
      yield* git(cwd, "push", "-u", remote, `${branch}:topic`);
      yield* git(cwd, "commit", "--allow-empty", "-m", "remote advance");
      yield* git(cwd, "push", remote, `${branch}:topic`);
      yield* git(cwd, "reset", "--hard", "main");
      yield* git(cwd, "checkout", "main");
    }
    yield* git(cwd, "config", "branch.review.yunoo-pull-request-source", "outside");
    yield* fileSystem.makeDirectory(`${cwd}/.git/hooks`, { recursive: true });
    yield* fileSystem.writeFileString(
      `${cwd}/.git/hooks/post-checkout`,
      "#!/bin/sh\ntouch hook-ran\n",
    );
    yield* fileSystem.chmod(`${cwd}/.git/hooks/post-checkout`, 0o755);

    /** What `worktreePath` holds, and whether scripts and hooks were left to the person there. */
    const describeWorktree = Effect.fnUntraced(function* (worktreePath: string) {
      const branch = yield* git(worktreePath, "branch", "--show-current");
      return {
        commit: yield* git(worktreePath, "log", "-1", "--format=%s"),
        isOutside: yield* isOutsidePullRequestBranch(driver, worktreePath, branch),
        hookRan: yield* fileSystem.exists(`${worktreePath}/hook-ran`),
      };
    });
    return { git, describeWorktree };
  },
);
