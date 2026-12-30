import { assert, it } from "@effect/vitest";
import {
  type BotDetails,
  BotId,
  BotNotFoundError,
  CommandId,
  type ModelSelection,
  type OrchestrationV2ThreadShell,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  SpaceId,
  ThreadId,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { Bots } from "./Bots.ts";
import { Spaces } from "./Spaces.ts";
import { withThreadBotSelection } from "./threadBotSelection.ts";

const claude: ServerProvider = {
  instanceId: ProviderInstanceId.make("claude"),
  driver: ProviderDriverKind.make("claudeAgent"),
  status: "ready",
  enabled: true,
  installed: true,
  auth: { status: "authenticated" },
  checkedAt: "2026-12-10T00:00:00.000Z",
  version: "1.0.0",
  slashCommands: [],
  skills: [],
  models: ["sonnet", "haiku"].map((slug) => ({
    slug,
    name: slug,
    isCustom: false,
    capabilities: {
      optionDescriptors: [
        {
          id: "effort",
          label: "Effort",
          type: "select" as const,
          options: [
            { id: "low", label: "Low" },
            { id: "high", label: "High" },
          ],
        },
      ],
    },
  })),
};

const threadSelection: ModelSelection = { instanceId: claude.instanceId, model: "sonnet" };

const hugo = (model: BotDetails["model"], effort: string | null): BotDetails => ({
  id: BotId.make("hugo"),
  name: "Hugo",
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model,
  effort,
  permissions: "approval-required",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
  instructions: "",
  folder: "/bots/hugo",
});

const shop = SpaceId.make("shop");

const resolve = (botId: BotId | null, bot: BotDetails | null, leaving?: BotId) =>
  withThreadBotSelection({
    type: "thread.bot.set",
    commandId: CommandId.make("switch"),
    threadId: ThreadId.make("thread"),
    botId,
    // A client's own values never reach the orchestrator.
    modelSelection: { instanceId: claude.instanceId, model: "from-client" },
    runtimeMode: "full-access",
    spaceId: SpaceId.make("from-client"),
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.mock(ThreadManagementService)({
          getThreadShell: () =>
            Effect.succeed({
              modelSelection: threadSelection,
              runtimeMode: "full-access",
              ...(leaving === undefined ? {} : { botId: leaving }),
            } as OrchestrationV2ThreadShell),
        }),
        Layer.mock(Bots)({
          get: (id) =>
            bot === null ? Effect.fail(new BotNotFoundError({ id })) : Effect.succeed(bot),
        }),
        Layer.mock(Spaces)({ ofBot: () => Effect.succeed(shop) }),
        Layer.mock(ProviderRegistry)({ getProviders: Effect.succeed([claude]) }),
      ),
    ),
  );

it.effect("takes the bot's model, effort and permissions", () =>
  Effect.gen(function* () {
    const command = yield* resolve(
      BotId.make("hugo"),
      hugo({ instanceId: claude.instanceId, model: "haiku" }, "low"),
    );
    assert.deepInclude(command, {
      modelSelection: {
        instanceId: claude.instanceId,
        model: "haiku",
        options: [{ id: "effort", value: "low" }],
      },
      runtimeMode: "approval-required",
    });
  }),
);

it.effect("keeps the thread's model for a bot without one", () =>
  Effect.gen(function* () {
    const command = yield* resolve(BotId.make("hugo"), hugo(null, null));
    assert.deepInclude(command, {
      modelSelection: threadSelection,
      runtimeMode: "approval-required",
    });
  }),
);

it.effect("leaves the thread's model and permissions alone without a bot", () =>
  Effect.gen(function* () {
    const command = yield* resolve(null, null);
    assert.isFalse("modelSelection" in command);
    assert.isFalse("runtimeMode" in command);
    assert.isFalse("spaceId" in command);
  }),
);

it.effect("leaves the thread in the space of the bot it loses, whatever the client says", () =>
  Effect.gen(function* () {
    assert.deepInclude(yield* resolve(null, null, BotId.make("lea")), { spaceId: shop });
    const given = yield* resolve(BotId.make("hugo"), hugo(null, null), BotId.make("lea"));
    assert.isFalse("spaceId" in given);
  }),
);

it.effect("refuses a bot that is gone", () =>
  Effect.gen(function* () {
    const error = yield* resolve(BotId.make("hugo"), null).pipe(Effect.flip);
    assert.equal(error._tag, "BotNotFoundError");
    assert.include(error.message, "hugo");
  }),
);
