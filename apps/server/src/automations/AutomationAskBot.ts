// "Create with a bot": the owner says what to automate, and a bot prepares it in a thread of its
// own. It publishes nothing: what it prepares waits for the owner in `AutomationReview`.
import {
  AutomationAskBotError,
  type AutomationAskBotInput,
  type AutomationAskBotResult,
  AutomationsDisabledError,
  type BotFileInvalidError,
  type BotNotFoundError,
  type BotStorageError,
  CommandId,
  MessageId,
  ThreadId,
} from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { botThreadModel } from "../bots/BotMainThread.ts";
import * as Bots from "../bots/Bots.ts";
import { AUTOMATION_DRAFT_THREAD_PREFIX } from "../bots/botTask.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";

export class AutomationAskBot extends Context.Service<
  AutomationAskBot,
  {
    /** Opens a thread of the bot on the request, with the rights that bot has. */
    readonly ask: (
      input: AutomationAskBotInput,
    ) => Effect.Effect<
      AutomationAskBotResult,
      | AutomationAskBotError
      | AutomationsDisabledError
      | BotNotFoundError
      | BotFileInvalidError
      | BotStorageError
    >;
  }
>()("yunoo/automations/AutomationAskBot") {}

const make = Effect.gen(function* () {
  const bots = yield* Bots.Bots;
  const launches = yield* ThreadLaunchService.ThreadLaunchService;
  const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const random = yield* SecureRandom.SecureRandom;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  return AutomationAskBot.of({
    ask: Effect.fn("AutomationAskBot.ask")(function* ({ botId, request }) {
      const { automationsEnabled } = yield* settings.getSettings.pipe(
        Effect.orElseSucceed(() => ({ automationsEnabled: false })),
      );
      if (!automationsEnabled) return yield* new AutomationsDisabledError();
      const failed = (reason: string) => (cause: object) =>
        new AutomationAskBotError({ reason, cause });
      const bot = yield* bots.get(botId);
      // The folder of its main chat: bot.json, which sets its rights, is outside it.
      const folder = path.join(bot.folder, "chat");
      yield* fs
        .makeDirectory(folder, { recursive: true })
        .pipe(Effect.mapError(failed("its folder could not be created")));
      const { projectId } = yield* folders.ensureScratchProject.pipe(
        Effect.mapError((cause) => failed(cause.message)(cause)),
      );
      const { modelSelection } = yield* botThreadModel(bot, projectId).pipe(
        Effect.provideService(ProviderRegistry.ProviderRegistry, providers),
        Effect.provideService(ServerSettings.ServerSettingsService, settings),
        Effect.mapError((cause) => failed(cause.reason)(cause)),
      );
      const uuid = yield* random.uuidV4().pipe(Effect.mapError(failed("no thread id")));
      const threadId = ThreadId.make(`${AUTOMATION_DRAFT_THREAD_PREFIX}${bot.id}:${uuid}`);
      yield* launches
        .launch({
          commandId: CommandId.make(`automation-draft-create:${threadId}`),
          threadId,
          projectId,
          title: `Automation: ${request.slice(0, 60)}`,
          titleRenamed: true,
          modelSelection,
          runtimeMode: bot.permissions,
          interactionMode: "default",
          // No project checkout, no worktree, no branch.
          workspaceStrategy: { type: "existing_worktree", worktreePath: folder },
          botId: bot.id,
          createdBy: "user",
          creationSource: "server",
          // The request alone: what the bot does with it is in its instructions.
          initialMessage: { messageId: MessageId.make(threadId), text: request, attachments: [] },
        })
        .pipe(Effect.mapError((cause) => failed(cause.message)(cause)));
      return { threadId };
    }),
  });
});

export const layer = Layer.effect(AutomationAskBot, make);
