import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type BotDetails,
  BotId,
  DEFAULT_SERVER_SETTINGS,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as Bots from "../bots/Bots.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AutomationAskBot from "./AutomationAskBot.ts";

const scratch = ProjectId.make("project:scratch");
const claude = ProviderInstanceId.make("claude");
const provider: ServerProvider = {
  instanceId: claude,
  driver: ProviderDriverKind.make("claudeAgent"),
  status: "ready",
  enabled: true,
  installed: true,
  auth: { status: "authenticated" },
  checkedAt: "2026-12-26T00:00:00.000Z",
  version: "1.0.0",
  slashCommands: [],
  skills: [],
  models: [],
};

/** Asks Hugo for an automation; gives the threads launched and how it went. */
const asked = (providers: ReadonlyArray<ServerProvider>, automationsEnabled = true) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-ask-bot-" });
    const bot: BotDetails = {
      id: BotId.make("hugo"),
      name: "Hugo",
      role: "Team lead",
      picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
      projects: [],
      model: null,
      effort: null,
      permissions: "approval-required",
      skills: [],
      mergesAlone: false,
      createdAt: "2026-12-26T00:00:00.000Z",
      updatedAt: "2026-12-26T00:00:00.000Z",
      instructions: "",
      folder,
    };
    const launches: Array<ThreadLaunchService.ThreadLaunchInput> = [];
    const layer = AutomationAskBot.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(Bots.Bots)({ get: () => Effect.succeed(bot) }),
          Layer.mock(ThreadLaunchService.ThreadLaunchService)({
            launch: (input) =>
              Effect.sync(() => {
                launches.push(input);
                return { threadId: input.threadId!, projection: {} as never, resumed: false };
              }),
          }),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            ensureScratchProject: Effect.succeed({ projectId: scratch }),
            namedProjectsRoot: "/unused",
          }),
          Layer.mock(ProviderRegistry.ProviderRegistry)({
            getProviders: Effect.succeed(providers),
          }),
          Layer.mock(ServerSettings.ServerSettingsService)({
            getSettings: Effect.succeed({ ...DEFAULT_SERVER_SETTINGS, automationsEnabled }),
          }),
          SecureRandom.layerWebCrypto,
        ),
      ),
    );
    const outcome = yield* Effect.flatMap(AutomationAskBot.AutomationAskBot, (service) =>
      service.ask({ botId: bot.id, request: "Sort the new issues" }),
    ).pipe(Effect.provide(layer), Effect.result);
    return { launches, outcome, chat: path.join(folder, "chat") };
  });

it.effect("opens a thread of the bot on the request alone, with the bot's own rights", () =>
  Effect.gen(function* () {
    const { launches, outcome, chat } = yield* asked([provider]);
    assert.lengthOf(launches, 1);
    const thread = launches[0]!;
    assert.match(String(thread.threadId), /^automation-draft:hugo:/u);
    assert.deepInclude(thread, {
      projectId: scratch,
      botId: BotId.make("hugo"),
      runtimeMode: "approval-required",
      workspaceStrategy: { type: "existing_worktree", worktreePath: chat },
      createdBy: "user",
      initialMessage: {
        messageId: MessageId.make(String(thread.threadId)),
        text: "Sort the new issues",
        attachments: [],
      },
    });
    assert.deepStrictEqual(
      outcome._tag === "Success" ? outcome.success.threadId : null,
      thread.threadId!,
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("opens nothing with automations off, or without a model that runs", () =>
  Effect.gen(function* () {
    for (const [{ launches, outcome }, tag] of [
      [yield* asked([provider], false), "AutomationsDisabledError"],
      [yield* asked([]), "AutomationAskBotError"],
    ] as const) {
      assert.lengthOf(launches, 0);
      assert.strictEqual(outcome._tag === "Failure" ? outcome.failure._tag : null, tag);
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
