import {
  type BotId,
  OrchestratorMcpFailure,
  type OrchestrationV2ThreadLaunchWorkspaceStrategy,
  type OrchestrationV2ThreadShell,
  type ProjectId,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Bots from "../bots/Bots.ts";
import type * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";

/**
 * Where a bot's new thread in a project works, for `yunoo_thread_launch` and `create_threads`:
 * never in the project's main checkout.
 */

// Anchored to the fatal line: other diagnostics, such as a dubious-ownership refusal, quote the path.
const NON_REPOSITORY_FATAL =
  /^fatal: (?:not a git repository|gitfile does not point to a valid repository)/im;

/** What the checkout is on: a branch, a commit without a branch (`branch: null`), or no commit at all (`undefined`). */
const readCheckout = Effect.fn("mcp.readCheckout")(function* (
  workspaceRoot: string,
): Effect.fn.Return<
  { readonly branch: string | null } | undefined,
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
      operation: "mcp.readCheckout",
      cwd: workspaceRoot,
      // Not peeled: a branch whose tip object is missing still resolves, so only an unborn HEAD exits 1.
      args: ["rev-parse", "--verify", "--quiet", "HEAD"],
      allowNonZeroExit: true,
      timeoutMs: 5_000,
    })
    .pipe(Effect.orElseSucceed(() => null));
  // Only Git saying "no commit yet" (exit 1) or "not a repository" means there is no commit.
  if (commit?.exitCode === 1 || (commit !== null && NON_REPOSITORY_FATAL.test(commit.stderr)))
    return undefined;
  if (commit?.exitCode !== 0) return yield* unreadable;
  // symbolic-ref skips the index, so a held index lock cannot drop the launch into the shared checkout.
  const head = yield* git
    .execute({
      operation: "mcp.readCheckout",
      cwd: workspaceRoot,
      args: ["symbolic-ref", "--quiet", "--short", "HEAD"],
      allowNonZeroExit: true,
      timeoutMs: 5_000,
    })
    .pipe(Effect.orElseSucceed(() => null));
  if (head?.exitCode === 1) return { branch: null };
  const branch = head?.exitCode === 0 ? head.stdout.trim() : "";
  if (branch.length === 0) return yield* unreadable;
  return { branch };
});

const worktreeFrom = (baseRef: string): OrchestrationV2ThreadLaunchWorkspaceStrategy => ({
  type: "worktree",
  baseRef,
});

/** Branches from the checkout's current branch, as the composer does; a checkout with no commit or a detached HEAD stays shared. */
export const defaultWorktreeStrategy = Effect.fn("mcp.defaultWorktreeStrategy")(function* (
  workspaceRoot: string,
) {
  const checkout = yield* readCheckout(workspaceRoot);
  return checkout === undefined || checkout.branch === null
    ? undefined
    : worktreeFrom(checkout.branch);
});

/** A bot's task that names no workspace, or `root`, would run in the project's main checkout. */
export const asksForMainCheckout = (
  botId: BotId | undefined,
  strategy: OrchestrationV2ThreadLaunchWorkspaceStrategy | undefined,
) => botId !== undefined && (strategy === undefined || strategy.type === "root");

/**
 * A bot's thread that would use the main checkout gets a worktree of its own instead. On a detached
 * HEAD it starts from that commit, named `HEAD` as `botLaunch` does.
 */
export const botWorktreeStrategy = Effect.fn("mcp.botWorktreeStrategy")(function* (project: {
  readonly title: string;
  readonly workspaceRoot: string;
}) {
  const checkout = yield* readCheckout(project.workspaceRoot);
  if (checkout === undefined)
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: `A bot works in a worktree of its own, and "${project.title}" has no Git commit to start one from. No thread was created.`,
    });
  return worktreeFrom(checkout.branch ?? "HEAD");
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

const protectedRefusal = (reason: string) =>
  new OrchestratorMcpFailure({
    code: "invalid_request",
    message: `${reason} Nothing was started.`,
  });

/** The bot a thread works for, one of this environment's, if it has any. */
const localBotOf = ({
  botId,
  originBot,
}: Pick<OrchestrationV2ThreadShell, "botId" | "originBot">) =>
  botId ?? (originBot?.linkSessionId === undefined ? originBot?.botId : undefined);

/** Under protection a bot opens threads only in the projects its owner gave it. */
export const requireBotsProject = Effect.fn("mcp.requireBotsProject")(function* (
  bots: Option.Option<Bots.Bots["Service"]>,
  caller: Pick<OrchestrationV2ThreadShell, "botId" | "originBot">,
  projectId: ProjectId,
) {
  const botId = localBotOf(caller);
  const bot =
    botId === undefined || Option.isNone(bots)
      ? Option.none()
      : yield* bots.value.get(botId).pipe(Effect.option);
  if (Option.isNone(bot) || !Bots.worksIn(bot.value, projectId))
    return yield* protectedRefusal(
      "Protection is on: a bot opens threads only in its own projects, and this one isn't. Pick one of yours, or ask the user to add it.",
    );
});

/**
 * Where a thread a bot opens works while protection is on: a worktree of the bots' copy, in the
 * caller's project or one of its bot's. None with protection off, when the rules above apply.
 * `caller` is undefined for a linked environment, whose link says what it may reach.
 */
export const protectedPlacement = Effect.fn("mcp.protectedPlacement")(function* (input: {
  readonly launches: Pick<ThreadLaunch.ThreadLaunchService["Service"], "botsWorkspace">;
  readonly bots: Option.Option<Bots.Bots["Service"]>;
  readonly caller:
    | Pick<OrchestrationV2ThreadShell, "projectId" | "botId" | "originBot">
    | undefined;
  readonly projectId: ProjectId;
  readonly workspaceStrategy?: ThreadLaunch.ThreadLaunchWorkspaceStrategy | undefined;
  readonly from?: string | null | undefined;
}) {
  const { launches, bots, caller, projectId, workspaceStrategy, from } = input;
  const placement = yield* launches
    .botsWorkspace({ projectId, workspaceStrategy, from })
    .pipe(Effect.mapError(({ message }) => protectedRefusal(message)));
  if (Option.isSome(placement) && caller !== undefined && caller.projectId !== projectId)
    yield* requireBotsProject(bots, caller, projectId);
  return placement;
});
