// How a scheduled task sends its prompt: to the thread it is bound to, or to a new one. A task of
// the scheduler and a step of an automation both go through here, so they land the same way.
import {
  type CommandId,
  type MessageId,
  type ProjectId,
  type ScheduledTask,
  type ScheduledTaskThreadMode,
  type ThreadId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as Bots from "../bots/Bots.ts";
import { botLaunch } from "../bots/botTask.ts";
import { OrchestratorDispatchError } from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { userFacingDispatchErrorMessage } from "../orchestration-v2/UserFacingErrors.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as BotAccount from "../protect/BotAccount.ts";
import { isBotThread } from "../protect/botTools.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";

/** Every later run of a task whose bot is gone fails the same way, so the task is paused. */
export class ScheduledTaskBotGoneError extends Schema.TaggedError<ScheduledTaskBotGoneError>()(
  "ScheduledTaskBotGoneError",
  { message: Schema.String },
) {}

const isOrchestratorDispatchError = Schema.is(OrchestratorDispatchError);
const isThreadLaunchError = Schema.is(ThreadLaunchService.ThreadLaunchError);

export function errorMessage(error: unknown): string {
  const failure = Cause.isCause(error) ? Cause.squash(error) : error;
  return failure instanceof Error ? failure.message : String(failure);
}

/** Why a prompt was not sent, for the task's owner. */
export function dispatchErrorMessage(cause: Cause.Cause<unknown>): string {
  const failure = Cause.squash(cause);
  // Direct orchestration refusals are user-facing; nested defects can contain private data.
  if (isOrchestratorDispatchError(failure) && typeof failure.cause === "string") {
    return userFacingDispatchErrorMessage(failure.cause) ?? errorMessage(failure);
  }
  // A launch's string causes are its own short reasons, such as "Project no longer exists.";
  // its message only names the command id and step.
  if (isThreadLaunchError(failure) && typeof failure.cause === "string") {
    return failure.cause;
  }
  return errorMessage(failure);
}

export interface TaskToSend extends Pick<
  ScheduledTask,
  | "id"
  | "title"
  | "prompt"
  | "projectId"
  | "threadId"
  | "botId"
  | "workspaceStrategy"
  | "modelSelection"
  | "runtimeMode"
  | "interactionMode"
  | "createdBy"
  | "creationSource"
> {
  readonly threadMode: ScheduledTaskThreadMode;
}

export const make = Effect.gen(function* () {
  const threadLaunch = yield* ThreadLaunchService.ThreadLaunchService;
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const managedFolders = yield* ManagedProjectFolders.ManagedProjectFolders;
  // Optional like in RuntimePolicy: without bots on this server, no bot can be named.
  const bots = yield* Effect.serviceOption(Bots.Bots);
  const providers = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
  const account = yield* Effect.serviceOption(BotAccount.BotAccount);

  // A folder that is not a Git repository, Scratch included, cannot hold a worktree.
  // Checked at fire time too: rows saved before this fallback, or whose folder has
  // since stopped being a repository, still carry a worktree strategy. Selected tracked
  // repositories get worktrees whether or not the project folder is a repository.
  const resolveWorkspaceStrategy = Effect.fn("taskLaunch.resolveWorkspaceStrategy")(function* (
    projectId: ProjectId,
    strategy: ScheduledTask["workspaceStrategy"],
  ) {
    return strategy.type === "worktree" &&
      ((yield* managedFolders.isScratchProject(projectId)) ||
        ((strategy.repositories ?? []).length === 0 &&
          (yield* threadLaunch.isNonGitProject(projectId))))
      ? ({ type: "root" } as const)
      : strategy;
  });

  /**
   * A bot's run launches as a task of that bot, read again at each run: its model, effort and
   * permissions, capped at the task's, in a worktree.
   */
  const launchSettings = Effect.fn("taskLaunch.launchSettings")(function* (task: TaskToSend) {
    const botId = task.botId;
    if (botId === undefined) {
      return {
        modelSelection: task.modelSelection,
        runtimeMode: task.runtimeMode,
        workspaceStrategy: yield* resolveWorkspaceStrategy(task.projectId, task.workspaceStrategy),
      };
    }
    const gone = new ScheduledTaskBotGoneError({
      message: `Bot ${botId} no longer exists on this environment.`,
    });
    if (Option.isNone(bots)) return yield* gone;
    const bot = yield* bots.value
      .get(botId)
      .pipe(Effect.catchTags({ BotNotFoundError: () => Effect.fail(gone) }));
    const resolved = yield* botLaunch(
      bot,
      {
        modelSelection: task.modelSelection,
        runtimeMode: task.runtimeMode,
        workspaceStrategy: task.workspaceStrategy,
        ceiling: task.runtimeMode,
      },
      Option.isNone(providers) ? [] : yield* providers.value.getProviders,
    );
    // Asked again at each run: protection, the bot's projects and its copy change in between.
    const place = (workspaceStrategy?: ScheduledTask["workspaceStrategy"]) =>
      threadLaunch.botsWorkspace({ projectId: task.projectId, workspaceStrategy });
    const placed = yield* place(resolved.workspaceStrategy).pipe(Effect.catch(() => place()));
    if (Option.isSome(placed) && task.createdBy === "agent" && !Bots.worksIn(bot, task.projectId)) {
      return yield* new BotAccount.BotAccountError({
        reason: `Protection is on: ${bot.name} scheduled this itself, and no longer works in this project. Add the project to ${bot.name}'s, or delete the task.`,
      });
    }
    return {
      ...resolved,
      workspaceStrategy: Option.isSome(placed)
        ? placed.value
        : yield* resolveWorkspaceStrategy(task.projectId, resolved.workspaceStrategy),
      botId,
    };
  });

  /**
   * Sends the task's prompt once under these ids, however often it is asked for, and gives the
   * thread it went to. `bind` keeps the thread a one-thread task just launched.
   */
  const send = Effect.fn("taskLaunch.send")(function* <R>(
    task: TaskToSend,
    ids: { readonly commandId: CommandId; readonly messageId: MessageId },
    bind: (threadId: ThreadId) => Effect.Effect<void, never, R>,
  ) {
    const { commandId, messageId } = ids;
    // A bound thread can move to another project (No project to a project) while
    // this fires. Follow it; one move needs at most two retries. Same ids replay safely.
    const sendBound = (
      threadId: ThreadId,
      projectId: ProjectId,
      retries: number,
    ): ReturnType<typeof threadManagement.sendToThread> =>
      threadManagement
        .sendToThread({
          projectId,
          commandId,
          threadId,
          messageId,
          scheduledTaskId: task.id,
          text: task.prompt,
          attachments: [],
          mode: "queue",
          ...(task.threadMode === "fresh_session" ? { freshContext: true } : {}),
          createdBy: task.createdBy,
          creationSource: task.creationSource,
        })
        .pipe(
          Effect.catchTags({
            ThreadManagementThreadNotFoundError: (error) =>
              retries === 0
                ? Effect.fail(error)
                : threadManagement.getThreadShell(threadId).pipe(
                    Effect.orElseSucceed(() => null),
                    Effect.flatMap((shell) =>
                      shell === null || shell.projectId === projectId
                        ? Effect.fail(error)
                        : sendBound(threadId, shell.projectId, retries - 1),
                    ),
                  ),
          }),
        );
    if (task.threadId !== null) {
      // A bot's prompt never lands in a thread that runs as the owner.
      if (task.botId !== undefined && Option.isSome(account) && (yield* account.value.isOn)) {
        const bound = yield* threadManagement.getThreadShell(task.threadId);
        if (bound !== null && !isBotThread(bound)) {
          return yield* new BotAccount.BotAccountError({
            reason:
              "Protection is on: this automation is a bot's, and its thread now runs as you. Give the thread its bot back, or choose where the automation runs.",
          });
        }
      }
      // The stored selection only seeds fresh threads. A bound run
      // follows the thread's current provider, so it passes none.
      yield* sendBound(task.threadId, task.projectId, 2);
      return task.threadId;
    }
    const settings = yield* launchSettings(task);
    const { threadId } = yield* threadLaunch.launch({
      commandId,
      projectId: task.projectId,
      title: task.title,
      titleRenamed: true,
      ...settings,
      interactionMode: task.interactionMode,
      initialMessage: {
        messageId,
        scheduledTaskId: task.id,
        text: task.prompt,
        attachments: [],
      },
      createdBy: task.createdBy,
      creationSource: task.creationSource,
    });
    if (task.threadMode !== "new_thread") yield* bind(threadId);
    return threadId;
  });

  return { resolveWorkspaceStrategy, send };
});
