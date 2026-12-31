import {
  type Bot,
  type BotFileInvalidError,
  type BotSettingsDecisionError,
  type BotId,
  BotMainThreadError,
  type BotNotFoundError,
  type BotStorageError,
  type BotUpdateInput,
  CommandId,
  type ProjectId,
  DEFAULT_MODEL,
  DEFAULT_MODEL_BY_PROVIDER,
  isProviderAvailable,
  type ServerProvider,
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
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Bots from "./Bots.ts";
import { BOT_DRIVERS, botModelSelection } from "./botTask.ts";

const MAIN_THREAD_PREFIX = "bot-main:";
/** Whether a thread was opened as a bot's main chat, even of a bot whose file cannot be read. */
export const isBotMainThreadId = (threadId: ThreadId) => threadId.startsWith(MAIN_THREAD_PREFIX);

export class BotMainThread extends Context.Service<
  BotMainThread,
  {
    /**
     * The bot's main chat, unarchived if it was archived. The first time, or once that thread is
     * gone, belongs to another bot or runs elsewhere, a new empty one with the bot's permissions,
     * model and effort: a No project thread that runs in `chat/` in the bot's folder, with no
     * worktree. The main chat never settles by itself.
     */
    readonly open: (
      id: BotId,
    ) => Effect.Effect<
      ThreadId,
      BotMainThreadError | BotNotFoundError | BotFileInvalidError | BotStorageError
    >;
    /**
     * `Bots.update`, then, when the bot's permissions, model or effort changed, the same change on
     * its main chat. A mode picked by hand in the chat stays until then. Failing to apply them is
     * logged: the update itself holds.
     */
    readonly updateBot: (
      input: BotUpdateInput,
    ) => Effect.Effect<
      Bot,
      BotNotFoundError | BotFileInvalidError | BotSettingsDecisionError | BotStorageError
    >;
  }
>()("yunoo/bots/BotMainThread") {}

// Enabled, installed, signed in and ready, on a driver that takes a bot's prompt.
export const runsBots = (provider: ServerProvider) =>
  BOT_DRIVERS.has(provider.driver) &&
  provider.enabled &&
  provider.installed &&
  provider.status === "ready" &&
  provider.auth.status !== "unauthenticated" &&
  isProviderAvailable(provider);

/** A bot's new thread could not get a model. */
export class BotModelError extends Schema.TaggedError<BotModelError>()("BotModelError", {
  reason: Schema.String,
}) {}

/**
 * The model a bot's new thread in `projectId` runs on, and its provider's driver: the bot's own,
 * else the default model when its provider is ready for a bot, else the first provider that is.
 */
export const botThreadModel = Effect.fn("botThreadModel")(function* (
  bot: Bot,
  projectId: ProjectId,
) {
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const ready = yield* providers.getProviders;
  const runnable = ready.find(runsBots);
  const defaultSelection = resolveProjectSettings(
    yield* settings.getSettings.pipe(
      Effect.mapError(() => new BotModelError({ reason: "settings unreadable" })),
    ),
    projectId,
  ).settings.defaultModelSelection;
  const fallback =
    bot.model ??
    (defaultSelection !== null &&
    ready.some(
      (provider) => provider.instanceId === defaultSelection.instanceId && runsBots(provider),
    )
      ? defaultSelection
      : runnable === undefined
        ? null
        : {
            instanceId: runnable.instanceId,
            model:
              runnable.models.find((model) => model.isDefault && !model.isCustom)?.slug ??
              DEFAULT_MODEL_BY_PROVIDER[runnable.driver] ??
              runnable.models[0]?.slug ??
              DEFAULT_MODEL,
          });
  if (fallback === null) {
    return yield* new BotModelError({
      reason: `${bot.name} has no model, and no provider it runs on is ready.`,
    });
  }
  const modelSelection = yield* botModelSelection(bot, fallback, ready).pipe(
    Effect.mapError((cause) => new BotModelError({ reason: cause.message })),
  );
  const driver = ready.find(
    (provider) => provider.instanceId === modelSelection.instanceId,
  )?.driver;
  return { modelSelection, driver };
});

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
  const newCommandId = (kind: string, id: BotId) =>
    random
      .uuidV4()
      .pipe(Effect.map((uuid) => CommandId.make(`bot-main-thread-${kind}:${id}:${uuid}`)));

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
          newCommandId(kind, id).pipe(Effect.mapError(failed("no command id")));
        const { projectId } = yield* folders.ensureScratchProject.pipe(
          Effect.mapError((cause) => failed(cause.message)(cause)),
        );
        // Logged, not failed: the chat opens all the same.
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
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not keep a bot's main chat unsettled.", {
                botId: id,
                threadId,
                cause,
              }),
            ),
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
          return current.id;
        }

        const { modelSelection } = yield* botThreadModel(bot, projectId).pipe(
          Effect.provideService(ProviderRegistry.ProviderRegistry, providers),
          Effect.provideService(ServerSettings.ServerSettingsService, settings),
          Effect.mapError((cause) => failed(cause.reason)(cause)),
        );
        const uuid = yield* random.uuidV4().pipe(Effect.mapError(failed("no thread id")));
        const threadId = ThreadId.make(`${MAIN_THREAD_PREFIX}${bot.id}:${uuid}`);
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

  /** The bot's permissions, model and effort on its main chat, without a "bot changed" line. */
  const applyBotSettings = Effect.fn("BotMainThread.applyBotSettings")(
    function* (bot: Bot) {
      if (bot.mainThreadId === undefined) return;
      const shell = yield* threads.getThreadShell(bot.mainThreadId);
      if (shell === null || shell.botId !== bot.id) return;
      if (shell.runtimeMode !== bot.permissions) {
        yield* threads.dispatch({
          type: "thread.runtime-mode.set",
          commandId: yield* newCommandId("permissions", bot.id),
          threadId: shell.id,
          runtimeMode: bot.permissions,
        });
      }
      const modelSelection = yield* botModelSelection(
        bot,
        shell.modelSelection,
        yield* providers.getProviders,
      );
      if (!modelSelectionsEqual(shell.modelSelection, modelSelection)) {
        yield* threads.dispatch({
          type: "thread.model-selection.set",
          commandId: yield* newCommandId("model", bot.id),
          threadId: shell.id,
          modelSelection,
        });
      }
    },
    (effect, bot) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not give a bot's main chat its new settings.", {
            botId: bot.id,
            cause,
          }),
        ),
      ),
  );

  const updateBot: BotMainThread["Service"]["updateBot"] = Effect.fn("BotMainThread.updateBot")(
    function* (input) {
      const before = yield* bots.get(input.id);
      const bot = yield* bots.update(input);
      if (
        before.permissions !== bot.permissions ||
        before.effort !== bot.effort ||
        before.model?.instanceId !== bot.model?.instanceId ||
        before.model?.model !== bot.model?.model
      ) {
        yield* applyBotSettings(bot);
      }
      return bot;
    },
  );

  return BotMainThread.of({ open, updateBot });
});

export const layer = Layer.effect(BotMainThread, make);
