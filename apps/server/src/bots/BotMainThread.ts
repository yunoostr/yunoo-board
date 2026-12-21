import {
  type BotFileInvalidError,
  type BotId,
  BotMainThreadError,
  type BotNotFoundError,
  type BotStorageError,
  CommandId,
  DEFAULT_MODEL,
  DEFAULT_MODEL_BY_PROVIDER,
  isProviderAvailable,
  type ProviderInstanceId,
  ThreadId,
} from "@yunoo/contracts";
import { modelSelectionsEqual } from "@yunoo/shared/model";
import { resolveProjectSettings } from "@yunoo/shared/projectSettings";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Bots from "./Bots.ts";
import { BOT_DRIVERS, botModelSelection } from "./botTask.ts";

export class BotMainThread extends Context.Service<
  BotMainThread,
  {
    /**
     * The bot's main chat, unarchived if it was archived, with the bot's permissions, model and
     * effort as they are now. The first time, or once that thread is gone, belongs to another bot
     * or runs elsewhere, a new empty one: a No project thread that runs in `chat/` in the bot's
     * folder, with no worktree. The main chat never settles by itself.
     */
    readonly open: (
      id: BotId,
    ) => Effect.Effect<
      ThreadId,
      BotMainThreadError | BotNotFoundError | BotFileInvalidError | BotStorageError
    >;
  }
>()("yunoo/bots/BotMainThread") {}

const make = Effect.gen(function* () {
  const bots = yield* Bots.Bots;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const launches = yield* ThreadLaunchService.ThreadLaunchService;
  const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const random = yield* SecureRandom.SecureRandom;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // ponytail: one lock for every bot, so two quick clicks open one thread; per-bot if it contends.
  const lock = yield* Semaphore.make(1);

  const open: BotMainThread["Service"]["open"] = (id) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const failed =
          (reason: string) =>
          (cause?: unknown): BotMainThreadError =>
            new BotMainThreadError({ id, reason, ...(cause === undefined ? {} : { cause }) });
        const bot = yield* bots.get(id);
        // A folder of its own in the bot's, so bot.json, which sets its rights, is outside it.
        const folder = path.join(bot.folder, "chat");
        yield* fs
          .makeDirectory(folder, { recursive: true })
          .pipe(Effect.mapError(failed("its folder could not be created")));
        const commandId = (kind: string) =>
          random.uuidV4().pipe(
            Effect.map((uuid) => CommandId.make(`bot-main-thread-${kind}:${id}:${uuid}`)),
            Effect.mapError(failed("no command id")),
          );
        const { projectId } = yield* folders.ensureScratchProject.pipe(
          Effect.mapError((cause) => failed(cause.message)(cause)),
        );
        const ready = yield* providers.getProviders;
        const keepUnsettled = (threadId: ThreadId) =>
          commandId("auto-settle").pipe(
            Effect.flatMap((id) =>
              threads.dispatch({
                type: "thread.auto-settle.set",
                commandId: id,
                threadId,
                enabled: false,
              }),
            ),
            Effect.mapError(failed("its thread could not be kept unsettled")),
          );
        const found =
          bot.mainThreadId === undefined
            ? null
            : yield* threads
                .getThreadShell(bot.mainThreadId)
                .pipe(Effect.mapError(failed("its thread could not be read")));
        // A thread given to another bot, or moved to a project or another folder, is no longer the chat.
        const current =
          found !== null &&
          found.botId === bot.id &&
          found.projectId === projectId &&
          found.worktreePath !== null &&
          path.resolve(found.worktreePath) === path.resolve(folder)
            ? found
            : null;
        if (current !== null) {
          if (current.archivedAt !== null) {
            yield* threads
              .dispatch({
                type: "thread.unarchive",
                commandId: yield* commandId("unarchive"),
                threadId: current.id,
              })
              .pipe(Effect.mapError(failed("its thread could not be unarchived")));
          }
          if (current.autoSettleDisabledAt == null) yield* keepUnsettled(current.id);
          // The bot's rights as they are now, as giving a thread to the bot sets them.
          const modelSelection = yield* botModelSelection(bot, current.modelSelection, ready).pipe(
            Effect.mapError((cause) => failed(cause.message)(cause)),
          );
          if (
            current.runtimeMode !== bot.permissions ||
            !modelSelectionsEqual(current.modelSelection, modelSelection)
          ) {
            yield* threads
              .dispatch({
                type: "thread.bot.set",
                commandId: yield* commandId("rights"),
                threadId: current.id,
                botId: bot.id,
                modelSelection,
                runtimeMode: bot.permissions,
              })
              .pipe(Effect.mapError(failed("its thread could not take the bot's settings")));
          }
          return current.id;
        }

        const runsBots = (instanceId: ProviderInstanceId) =>
          ready.some(
            (provider) => provider.instanceId === instanceId && BOT_DRIVERS.has(provider.driver),
          );
        const runnable = ready.find(
          (provider) =>
            BOT_DRIVERS.has(provider.driver) &&
            provider.enabled &&
            provider.installed &&
            provider.auth.status !== "unauthenticated" &&
            isProviderAvailable(provider),
        );
        const defaultSelection = resolveProjectSettings(
          yield* settings.getSettings.pipe(Effect.mapError(failed("settings unreadable"))),
          projectId,
        ).settings.defaultModelSelection;
        // A bot with no model takes the default model when a bot can run on it, else a ready provider.
        const fallback =
          bot.model ??
          (defaultSelection !== null && runsBots(defaultSelection.instanceId)
            ? defaultSelection
            : runnable === undefined
              ? null
              : {
                  instanceId: runnable.instanceId,
                  model:
                    DEFAULT_MODEL_BY_PROVIDER[runnable.driver] ??
                    runnable.models[0]?.slug ??
                    DEFAULT_MODEL,
                });
        if (fallback === null) {
          return yield* failed(`${bot.name} has no model, and no provider it runs on is ready.`)();
        }
        const modelSelection = yield* botModelSelection(bot, fallback, ready).pipe(
          Effect.mapError((cause) => failed(cause.message)(cause)),
        );
        const uuid = yield* random.uuidV4().pipe(Effect.mapError(failed("no thread id")));
        const threadId = ThreadId.make(`bot-main:${bot.id}:${uuid}`);
        // Named first: a launch cut short leaves no thread the next open would not find again.
        yield* bots.setMainThread(bot.id, threadId);
        yield* launches
          .launch({
            commandId: CommandId.make(`bot-main-thread-create:${threadId}`),
            threadId,
            projectId,
            title: bot.name,
            titleRenamed: true,
            modelSelection,
            runtimeMode: bot.permissions,
            interactionMode: "default",
            // No project checkout, no worktree, no branch.
            workspaceStrategy: { type: "existing_worktree", worktreePath: folder },
            botId: bot.id,
            createdBy: "user",
            creationSource: "server",
          })
          .pipe(Effect.mapError(failed("its thread could not be created")));
        yield* keepUnsettled(threadId);
        return threadId;
      }),
    );

  return BotMainThread.of({ open });
});

export const layer = Layer.effect(BotMainThread, make);
