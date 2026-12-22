import {
  type BotId,
  OrchestratorMcpFailure,
  type OrchestrationV2ThreadLaunchWorkspaceStrategy,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";

/**
 * Where a bot's new thread in a project works, for `yunoo_thread_launch` and `create_threads`:
 * never in the project's main checkout.
 */

// Anchored to the fatal line: other diagnostics, such as a dubious-ownership refusal, quote the path.
const NON_REPOSITORY_FATAL =
  /^fatal: (?:not a git repository|gitfile does not point to a valid repository)/im;

/** Branches from the checkout's current branch, as the composer does; a checkout with no commit or a detached HEAD stays shared. */
export const defaultWorktreeStrategy = Effect.fn("mcp.defaultWorktreeStrategy")(function* (
  workspaceRoot: string,
): Effect.fn.Return<
  OrchestrationV2ThreadLaunchWorkspaceStrategy | undefined,
  OrchestratorMcpFailure,
  GitVcsDriver.GitVcsDriver
> {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const unreadable = new OrchestratorMcpFailure({
    code: "orchestration_error",
    message:
      "Could not read the project's current branch for the new worktree. No thread was created. Retry, or pass workspaceStrategy.",
  });
  const commit = yield* git
    .execute({
      operation: "mcp.defaultWorktreeStrategy",
      cwd: workspaceRoot,
      // Not peeled: a branch whose tip object is missing still resolves, so only an unborn HEAD exits 1.
      args: ["rev-parse", "--verify", "--quiet", "HEAD"],
      allowNonZeroExit: true,
      timeoutMs: 5_000,
    })
    .pipe(Effect.orElseSucceed(() => null));
  // Only Git saying "no commit yet" (exit 1) or "not a repository" keeps the launch shared.
  if (commit?.exitCode === 1 || (commit !== null && NON_REPOSITORY_FATAL.test(commit.stderr)))
    return undefined;
  if (commit?.exitCode !== 0) return yield* unreadable;
  // symbolic-ref skips the index, so a held index lock cannot drop the launch into the shared checkout.
  const head = yield* git
    .execute({
      operation: "mcp.defaultWorktreeStrategy",
      cwd: workspaceRoot,
      args: ["symbolic-ref", "--quiet", "--short", "HEAD"],
      allowNonZeroExit: true,
      timeoutMs: 5_000,
    })
    .pipe(Effect.orElseSucceed(() => null));
  if (head?.exitCode === 1) return undefined;
  const branch = head?.exitCode === 0 ? head.stdout.trim() : "";
  if (branch.length === 0) return yield* unreadable;
  return { type: "worktree" as const, baseRef: branch };
});

/** A bot's task that names no workspace, or `root`, would run in the project's main checkout. */
export const asksForMainCheckout = (
  botId: BotId | undefined,
  strategy: OrchestrationV2ThreadLaunchWorkspaceStrategy | undefined,
) => botId !== undefined && (strategy === undefined || strategy.type === "root");

/** A bot's thread that would use the main checkout gets a worktree of its own instead. */
export const botWorktreeStrategy = Effect.fn("mcp.botWorktreeStrategy")(function* (project: {
  readonly title: string;
  readonly workspaceRoot: string;
}) {
  const strategy = yield* defaultWorktreeStrategy(project.workspaceRoot);
  if (strategy === undefined)
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: `A bot works in a worktree of its own, and "${project.title}" has no Git commit to start one from. No thread was created.`,
    });
  return strategy;
});

/**
 * An omitted startFromOrigin follows the new-worktree setting, as the composer and
 * yunoo_worktree_handoff do. Otherwise a stale local branch silently becomes the base.
 */
export const withStartFromOrigin = (
  strategy: OrchestrationV2ThreadLaunchWorkspaceStrategy | undefined,
  startFromOrigin: boolean,
) =>
  strategy?.type === "worktree" && strategy.startFromOrigin === undefined
    ? { ...strategy, startFromOrigin }
    : strategy;
