import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type Bot,
  type BotSecretAccess,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerSettings,
} from "@yunoo/contracts";
import type { DeepPartial } from "@yunoo/shared/Struct";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import * as Bots from "./Bots.ts";
import * as BotSecrets from "./BotSecrets.ts";
import { secretsRevision, threadSecrets, wasSecretTaken } from "./threadSecrets.ts";

// Every value here is made up.
const VALUE = "made-up-value-0001";
const claude = ProviderInstanceId.make("claudeAgent");
const claudeWithKey = ProviderInstanceId.make("claude-with-key");
const settings: DeepPartial<ServerSettings> = {
  providerInstances: {
    [claudeWithKey]: {
      driver: ProviderDriverKind.make("claudeAgent"),
      environment: [{ name: "shop_key", value: "the-provider's", sensitive: false }],
    },
  },
};

const layerSecrets = BotSecrets.layer.pipe(
  Layer.provide(ServerSecretStore.layer),
  Layer.provideMerge(ServerSettingsService.layerTest(settings)),
  Layer.provideMerge(Bots.layer),
  Layer.provide(SecureRandom.layerWebCrypto),
  Layer.provideMerge(
    Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-thread-secrets-" })),
  ),
);

const only = (bot: Bot): BotSecretAccess => ({
  type: "some",
  bots: [{ id: bot.id, since: bot.createdAt }],
});
const create = (name: string, access: BotSecretAccess, description = "") =>
  Effect.flatMap(BotSecrets.BotSecrets, (secrets) =>
    secrets.create({ name, description, access, value: Redacted.make(VALUE) }),
  ).pipe(Effect.map(({ secret }) => secret));
const makeBot = (name: string) => Effect.flatMap(Bots.Bots, (bots) => bots.create({ name }));
const on = (bot: Bot, instanceId = claude, asBots = false) =>
  threadSecrets({ botId: bot.id, instanceId, asBots });
const namesOn = (...args: Parameters<typeof on>) =>
  on(...args).pipe(Effect.map((secrets) => secrets.map(({ name }) => name)));

it.layer(NodeServices.layer)("threadSecrets", (it) => {
  it.effect("leaves a name its provider already sets, whatever the case", () =>
    Effect.gen(function* () {
      const hugo = yield* makeBot("Hugo");
      yield* create("SHOP_KEY", only(hugo));
      yield* create("MAIL_KEY", { type: "all" });
      assert.deepStrictEqual(yield* namesOn(hugo), ["SHOP_KEY", "MAIL_KEY"]);
      assert.deepStrictEqual(yield* namesOn(hugo, claudeWithKey), ["MAIL_KEY"]);
      // Under the bots' account the provider's variables stay out, so nothing stands in its way.
      assert.deepStrictEqual(yield* namesOn(hugo, claudeWithKey, true), ["SHOP_KEY", "MAIL_KEY"]);
      assert.deepStrictEqual(yield* namesOn(hugo, ProviderInstanceId.make("codex")), [
        "SHOP_KEY",
        "MAIL_KEY",
      ]);
      assert.deepStrictEqual(yield* namesOn(hugo, ProviderInstanceId.make("cursor")), []);
    }).pipe(Effect.provide(layerSecrets)),
  );

  it.effect("has a revision that follows the name, the use and the value, for that bot alone", () =>
    Effect.gen(function* () {
      const secrets = yield* BotSecrets.BotSecrets;
      const hugo = yield* makeBot("Hugo");
      const lea = yield* makeBot("Lea");
      const revisionOf = (bot: Bot) => Effect.map(on(bot), secretsRevision);
      assert.isUndefined(yield* revisionOf(hugo));
      const secret = yield* create("SHOP_KEY", only(hugo));
      const seen = [yield* revisionOf(hugo)];
      for (const [at, change] of [
        { description: "The shop" },
        { name: "STORE_KEY" },
        { value: Redacted.make("made-up-value-0002") },
      ].entries()) {
        yield* secrets.update({
          id: secret.id,
          version: secret.version + at,
          confirmedRemoving: [hugo.id],
          ...change,
        });
        seen.push(yield* revisionOf(hugo));
      }
      assert.strictEqual(new Set(seen).size, 4);
      assert.strictEqual(yield* revisionOf(hugo), seen[3]);
      assert.isUndefined(yield* revisionOf(lea));
    }).pipe(Effect.provide(layerSecrets)),
  );

  it.effect("tells a key taken back from one replaced", () =>
    Effect.gen(function* () {
      const secrets = yield* BotSecrets.BotSecrets;
      const hugo = yield* makeBot("Hugo");
      const shared = yield* create("SHOP_KEY", { type: "all" });
      const held = yield* on(hugo);
      const wasTaken = (from = held) => wasSecretTaken(hugo.id, from);
      assert.isFalse(yield* wasTaken());

      // Another value, then a key of its own in place of the one for all.
      yield* secrets.update({
        id: shared.id,
        version: shared.version,
        value: Redacted.make("made-up-value-0002"),
        confirmedRemoving: [],
      });
      const own = yield* create("SHOP_KEY", only(hugo));
      assert.isFalse(yield* wasTaken());

      // Its own is taken back: the one for all takes its place, but the agent holds the other.
      const heldOwn = yield* on(hugo);
      assert.deepStrictEqual(
        heldOwn.map(({ id, insteadOf }) => ({ id, insteadOf })),
        [{ id: own.id, insteadOf: [shared.id] }],
      );
      yield* secrets.remove({ id: own.id, version: own.version });
      assert.isTrue(yield* wasTaken(heldOwn));
      assert.isFalse(yield* wasTaken());

      yield* secrets.update({
        id: shared.id,
        version: shared.version + 1,
        access: { type: "none" },
        confirmedRemoving: [hugo.id],
      });
      assert.isTrue(yield* wasTaken());
      assert.isFalse(yield* wasTaken([]));
    }).pipe(Effect.provide(layerSecrets)),
  );

  it.effect("takes everything back from a deleted bot, and nothing while a list is unread", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const index = (yield* Path.Path).join(
        (yield* ServerConfig.ServerConfig).stateDir,
        "bot-secrets.json",
      );
      const hugo = yield* makeBot("Hugo");
      yield* create("SHOP_KEY", { type: "all" });
      const held = yield* on(hugo);
      const kept = yield* fs.readFileString(index);
      yield* fs.writeFileString(index, "{");
      assert.isFalse(yield* wasSecretTaken(hugo.id, held));
      assert.strictEqual((yield* Effect.flip(on(hugo)))._tag, "BotSecretStorageError");
      yield* fs.writeFileString(index, kept);

      const bots = yield* Bots.Bots;
      const lea = yield* makeBot("Lea");
      yield* bots.remove(hugo.id);
      assert.isTrue(yield* wasSecretTaken(hugo.id, held));
      assert.deepStrictEqual(yield* on(hugo), []);
      // No bot left to read may be their folder away.
      yield* bots.remove(lea.id);
      assert.isFalse(yield* wasSecretTaken(hugo.id, held));
    }).pipe(Effect.provide(layerSecrets)),
  );
});
