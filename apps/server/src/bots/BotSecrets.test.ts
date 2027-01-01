import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type Bot,
  BotId,
  type BotSecret,
  type BotSecretAccess,
  BotSecretCreateError,
  BotSecretCreateInput,
  BotSecretCreateResult,
  BotSecretDeleteResult,
  BotSecretList,
  BotSecretUpdateResult,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerSettings,
  WITHHELD,
} from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import type { DeepPartial } from "@yunoo/shared/Struct";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as LogMask from "../observability/LogMask.ts";
import * as BotAccount from "../protect/BotAccount.testkit.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import * as Bots from "./Bots.ts";
import * as BotSecrets from "./BotSecrets.ts";

// Every value here is made up.
const VALUE = "made-up-value-0001";
const OTHER_VALUE = "made-up-value-0002";

const decodeInput = Schema.decodeEffect(BotSecretCreateInput);
const decodeAny = Schema.decodeUnknownEffect(BotSecretCreateInput);
const encodeCreated = Schema.encodeEffect(Schema.fromJsonString(BotSecretCreateResult));
const encodeUpdated = Schema.encodeEffect(Schema.fromJsonString(BotSecretUpdateResult));
const encodeDeleted = Schema.encodeEffect(Schema.fromJsonString(BotSecretDeleteResult));
const encodeList = Schema.encodeEffect(Schema.fromJsonString(BotSecretList));
const encodeError = Schema.encodeEffect(Schema.fromJsonString(BotSecretCreateError));

const ALL: BotSecretAccess = { type: "all" };
const NONE: BotSecretAccess = { type: "none" };
const only = (...bots: ReadonlyArray<Bot>): BotSecretAccess => ({
  type: "some",
  bots: bots.map((bot) => ({ id: bot.id, since: bot.createdAt })),
});

const layerSecrets = (
  base: string | { readonly prefix: string } = { prefix: "yunoo-bot-secrets-" },
  settings: DeepPartial<ServerSettings> = {},
  store: Layer.Layer<
    ServerSecretStore.ServerSecretStore,
    never,
    ServerSecretStore.ServerSecretStore
  > = Layer.effect(ServerSecretStore.ServerSecretStore, ServerSecretStore.ServerSecretStore),
) =>
  BotSecrets.layer.pipe(
    Layer.provideMerge(store.pipe(Layer.provide(ServerSecretStore.layer))),
    Layer.provideMerge(ServerSettingsService.layerTest(settings)),
    Layer.provideMerge(Bots.layer),
    Layer.provide(SecureRandom.layerWebCrypto),
    Layer.provideMerge(Layer.fresh(ServerConfig.layerTest(process.cwd(), base))),
  );

const create = (name: string, access: BotSecretAccess, value: string = VALUE, description = "") =>
  Effect.flatMap(BotSecrets.BotSecrets, (secrets) =>
    secrets.create({ name, description, access, value: Redacted.make(value) }),
  );

const listed = Effect.gen(function* () {
  const first = yield* Stream.runHead((yield* BotSecrets.BotSecrets).list);
  return Option.getOrThrow(first);
});
const secretsNow = Effect.map(listed, (list): ReadonlyArray<BotSecret> => {
  if (list._tag !== "ready") throw new Error("The list is unreadable.");
  return list.secrets;
});
const given = (bot: Pick<Bot, "id">) =>
  Effect.flatMap(BotSecrets.BotSecrets, (secrets) => secrets.of(bot.id)).pipe(
    Effect.map((secrets) =>
      Object.fromEntries(secrets.map(({ name, value }) => [name, Redacted.value(value)])),
    ),
  );
const makeBot = (name: string) => Effect.flatMap(Bots.Bots, (bots) => bots.create({ name }));

const indexPath = Effect.gen(function* () {
  return (yield* Path.Path).join((yield* ServerConfig.ServerConfig).stateDir, "bot-secrets.json");
});
/** Every file of the data directory that holds `text`. */
const filesWith = Effect.fnUntraced(function* (text: string) {
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const found: Array<string> = [];
  for (const file of yield* fs.readDirectory(baseDir, { recursive: true })) {
    const full = path.join(baseDir, file);
    if ((yield* fs.stat(full)).type !== "File") continue;
    if ((yield* fs.readFileString(full)).includes(text)) found.push(file);
  }
  return found;
});

it.layer(NodeServices.layer)("BotSecrets", (it) => {
  it.effect("adds, changes, lists and deletes a key", () =>
    Effect.gen(function* () {
      const secrets = yield* BotSecrets.BotSecrets;
      const hugo = yield* makeBot("Hugo");
      const { secret, effects } = yield* create(" SHOP_KEY ", only(hugo), VALUE, " The shop ");
      assert.include(secret, { name: "SHOP_KEY", description: "The shop", value: "kept" });
      assert.deepStrictEqual(effects, { added: [hugo.id], replaced: [], removed: [] });
      assert.deepStrictEqual(yield* secretsNow, [secret]);
      assert.deepStrictEqual(yield* given(hugo), { SHOP_KEY: VALUE });

      yield* TestClock.adjust("1 minute");
      const described = yield* secrets.update({
        id: secret.id,
        version: secret.version,
        description: "The other shop",
        confirmedRemoving: [],
      });
      assert(described._tag === "saved");
      assert.deepStrictEqual(described.effects, { added: [], replaced: [], removed: [] });
      assert.deepStrictEqual(described.secret, {
        ...secret,
        description: "The other shop",
        version: 2,
      });
      const before = yield* secrets.of(hugo.id);

      const replaced = yield* secrets.update({
        id: secret.id,
        version: 2,
        value: Redacted.make(OTHER_VALUE),
        confirmedRemoving: [],
      });
      assert(replaced._tag === "saved");
      assert.deepStrictEqual(replaced.effects, { added: [], replaced: [hugo.id], removed: [] });
      assert.notStrictEqual(replaced.secret.valueChangedAt, secret.valueChangedAt);
      assert.strictEqual(replaced.secret.createdAt, secret.createdAt);
      assert.deepStrictEqual(yield* given(hugo), { SHOP_KEY: OTHER_VALUE });
      assert.notStrictEqual((yield* secrets.of(hugo.id))[0]?.revision, before[0]?.revision);
      assert.deepStrictEqual(yield* filesWith(VALUE), []);

      const deleted = yield* secrets.remove({ id: secret.id, version: 3 });
      assert.deepStrictEqual(deleted.effects, { added: [], replaced: [], removed: [hugo.id] });
      assert.deepStrictEqual(yield* secretsNow, []);
      assert.deepStrictEqual(yield* given(hugo), {});
      assert.deepStrictEqual(yield* filesWith(OTHER_VALUE), []);
    }).pipe(Effect.provide(layerSecrets())),
  );

  it.effect("gives a key to all bots, to some or to none", () =>
    Effect.gen(function* () {
      const hugo = yield* makeBot("Hugo");
      const nora = yield* makeBot("Nora");
      yield* create("FOR_ALL", ALL);
      yield* create("FOR_HUGO", only(hugo));
      yield* create("FOR_NONE", NONE);
      // No bot chosen is none.
      assert.deepStrictEqual((yield* create("EMPTY", only())).secret.access, NONE);
      assert.deepStrictEqual(yield* given(hugo), { FOR_ALL: VALUE, FOR_HUGO: VALUE });
      assert.deepStrictEqual(yield* given(nora), { FOR_ALL: VALUE });
      // One made later gets those for all too.
      assert.deepStrictEqual(yield* given(yield* makeBot("Zoe")), { FOR_ALL: VALUE });
      assert.deepStrictEqual(yield* given({ id: BotId.make("nobody") }), {});
    }).pipe(Effect.provide(layerSecrets())),
  );

  it.effect("gives a bot the key it is named in rather than the one for all", () =>
    Effect.gen(function* () {
      const hugo = yield* makeBot("Hugo");
      const nora = yield* makeBot("Nora");
      yield* create("SHOP_KEY", ALL);
      const own = yield* create("shop_key", only(hugo), OTHER_VALUE);
      assert.deepStrictEqual(own.effects, { added: [], replaced: [hugo.id], removed: [] });
      assert.deepStrictEqual(yield* given(hugo), { shop_key: OTHER_VALUE });
      assert.deepStrictEqual(yield* given(nora), { SHOP_KEY: VALUE });
      // Its value lost, it does not quietly become the other one.
      const store = yield* ServerSecretStore.ServerSecretStore;
      const [file] = yield* filesWith(OTHER_VALUE);
      yield* store.remove((yield* Path.Path).basename(file!, ".bin"));
      assert.deepStrictEqual(yield* given(hugo), {});
      assert.deepStrictEqual(
        (yield* secretsNow).map(({ name, value }) => [name, value]),
        [
          ["shop_key", "missing"],
          ["SHOP_KEY", "kept"],
        ],
      );
    }).pipe(Effect.provide(layerSecrets())),
  );

  it.effect("refuses a name that is not one, without repeating it", () =>
    Effect.gen(function* () {
      for (const name of [
        "",
        "  ",
        "1KEY",
        "SHOP-KEY",
        "SHOP KEY",
        "CLÉ",
        "A=B",
        "K".repeat(129),
      ]) {
        const error = yield* Effect.flip(create(name, ALL));
        assert.strictEqual(error._tag, "BotSecretNameInvalidError", name);
      }
      const pasted = yield* Effect.flip(create(`${VALUE}!`, ALL));
      assert.notInclude(JSON.stringify(pasted) + pasted.message, VALUE);
      assert.deepStrictEqual(yield* secretsNow, []);
    }).pipe(Effect.provide(layerSecrets())),
  );

  it.effect("refuses a reserved name in any case, and says which kind it is", () =>
    Effect.gen(function* () {
      const kindOf = (name: string) =>
        Effect.flip(create(name, NONE)).pipe(
          Effect.map((error) =>
            error._tag === "BotSecretNameReservedError" ? error.kind : error._tag,
          ),
        );
      for (const name of [
        "PATH",
        "path",
        "HOME",
        "SHELL",
        "TMPDIR",
        "BASH_ENV",
        "ENV",
        "ZDOTDIR",
        "LD_PRELOAD",
        "DYLD_INSERT_LIBRARIES",
        "NODE_OPTIONS",
        "PYTHONPATH",
        "GIT_ASKPASS",
        "SSH_AUTH_SOCK",
        "XDG_CONFIG_HOME",
        "https_proxy",
        "ELECTRON_RUN_AS_NODE",
        "YUNOO_X",
      ]) {
        assert.strictEqual(yield* kindOf(name), "system", name);
      }
      for (const name of [
        "OPENAI_API_KEY",
        "openai_api_key",
        "AWS_SECRET_ACCESS_KEY",
        "AWS_ACCESS_KEY_ID",
        "GH_TOKEN",
        "GITHUB_TOKEN",
        "ANTHROPIC_API_KEY",
        "CLAUDE_CONFIG_DIR",
        "CODEX_HOME",
      ]) {
        assert.strictEqual(yield* kindOf(name), "account", name);
      }
      // Near ones are free.
      for (const name of ["OPENROUTER_API_KEY", "HOMEPAGE_KEY", "MY_PATH", "DATABASE_URL"]) {
        assert.strictEqual((yield* create(name, NONE)).secret.name, name);
      }
    }).pipe(Effect.provide(layerSecrets())),
  );

  it.effect("refuses a name only where a bot would get two keys the same way", () =>
    Effect.gen(function* () {
      const secrets = yield* BotSecrets.BotSecrets;
      const hugo = yield* makeBot("Hugo");
      const nora = yield* makeBot("Nora");
      const zoe = yield* makeBot("Zoe");
      const forAll = (yield* create("SHOP_KEY", ALL)).secret;
      const taken = yield* Effect.flip(create("shop_key", ALL));
      assert(taken._tag === "BotSecretNameTakenError");
      assert.deepStrictEqual([taken.secretId, taken.botId], [forAll.id, null]);

      const forTwo = (yield* create("SHOP_KEY", only(hugo, nora))).secret;
      const shared = yield* Effect.flip(create("SHOP_KEY", only(zoe, nora)));
      assert(shared._tag === "BotSecretNameTakenError");
      assert.deepStrictEqual([shared.secretId, shared.botId], [forTwo.id, nora.id]);

      // Another bot, and no bot at all, are free; then so is a change, until it meets another.
      const forZoe = (yield* create("SHOP_KEY", only(zoe))).secret;
      const forNone = (yield* create("SHOP_KEY", NONE)).secret;
      const widened = yield* Effect.flip(
        secrets.update({ id: forNone.id, version: 1, access: only(zoe), confirmedRemoving: [] }),
      );
      assert(widened._tag === "BotSecretNameTakenError");
      assert.deepStrictEqual([widened.secretId, widened.botId], [forZoe.id, zoe.id]);
      const other = (yield* create("OTHER_KEY", only(hugo))).secret;
      const renamed = yield* Effect.flip(
        secrets.update({ id: other.id, version: 1, name: "SHOP_KEY", confirmedRemoving: [] }),
      );
      assert(renamed._tag === "BotSecretNameTakenError");
      assert.deepStrictEqual([renamed.secretId, renamed.botId], [forTwo.id, hugo.id]);
    }).pipe(Effect.provide(layerSecrets())),
  );

  it.effect("refuses a value too short to be withheld, or that no variable holds", () =>
    Effect.gen(function* () {
      const secrets = yield* BotSecrets.BotSecrets;
      const tagOf = (value: string) =>
        Effect.map(Effect.flip(create("SHOP_KEY", ALL, value)), (error) => error._tag);
      for (const value of ["", "1234567", "   1234567   ", "1234567\n1234567"]) {
        assert.strictEqual(yield* tagOf(value), "BotSecretValueTooShortError", value);
      }
      for (const value of ["12345678\u0000", "k".repeat(16_385)]) {
        assert.strictEqual(yield* tagOf(value), "BotSecretValueInvalidError");
      }
      const { secret } = yield* create("SHOP_KEY", ALL, "12345678");
      const error = yield* Effect.flip(
        secrets.update({
          id: secret.id,
          version: 1,
          value: Redacted.make("1234567"),
          confirmedRemoving: [],
        }),
      );
      assert.strictEqual(error._tag, "BotSecretValueTooShortError");
      assert.deepStrictEqual(yield* given(yield* makeBot("Hugo")), { SHOP_KEY: "12345678" });
    }).pipe(Effect.provide(layerSecrets())),
  );

  it.effect("asks before a change takes the key from a bot, and saves nothing until then", () =>
    Effect.gen(function* () {
      const secrets = yield* BotSecrets.BotSecrets;
      const hugo = yield* makeBot("Hugo");
      const nora = yield* makeBot("Nora");
      const { secret } = yield* create("SHOP_KEY", ALL);
      const narrowed = {
        id: secret.id,
        version: 1,
        access: only(hugo),
        value: Redacted.make(OTHER_VALUE),
      };
      assert.deepStrictEqual(yield* secrets.update({ ...narrowed, confirmedRemoving: [hugo.id] }), {
        _tag: "confirm",
        removing: [nora.id],
      });
      assert.deepStrictEqual(yield* secretsNow, [secret]);
      assert.deepStrictEqual(yield* given(nora), { SHOP_KEY: VALUE });
      const saved = yield* secrets.update({ ...narrowed, confirmedRemoving: [nora.id] });
      assert(saved._tag === "saved");
      assert.deepStrictEqual(saved.effects, {
        added: [],
        replaced: [hugo.id],
        removed: [nora.id],
      });
      // A new name takes the former one away. More bots take nothing.
      const renaming = { id: secret.id, version: 2, name: "STORE_KEY" };
      assert.deepStrictEqual(yield* secrets.update({ ...renaming, confirmedRemoving: [] }), {
        _tag: "confirm",
        removing: [hugo.id],
      });
      const renamed = yield* secrets.update({ ...renaming, confirmedRemoving: [hugo.id] });
      assert(renamed._tag === "saved");
      assert.deepStrictEqual(renamed.effects, {
        added: [hugo.id],
        replaced: [],
        removed: [hugo.id],
      });
      const widened = yield* secrets.update({
        id: secret.id,
        version: 3,
        access: ALL,
        confirmedRemoving: [],
      });
      assert(widened._tag === "saved");
      assert.deepStrictEqual(widened.effects, { added: [nora.id], replaced: [], removed: [] });
    }).pipe(Effect.provide(layerSecrets())),
  );

  it.effect("refuses a change made from an older version, or on a deleted key", () =>
    Effect.gen(function* () {
      const secrets = yield* BotSecrets.BotSecrets;
      const { secret } = yield* create("SHOP_KEY", ALL);
      const change = { id: secret.id, version: 1, description: "a", confirmedRemoving: [] };
      // Two devices at once: one of them wins, the other is told.
      const tags = yield* Effect.forEach(
        [change, change],
        (each) =>
          Effect.match(secrets.update(each), {
            onFailure: (error) => error._tag,
            onSuccess: (done) => done._tag,
          }),
        { concurrency: "unbounded" },
      );
      assert.deepStrictEqual(tags.toSorted(), ["BotSecretChangedError", "saved"]);
      assert.strictEqual(
        (yield* Effect.flip(secrets.remove({ id: secret.id, version: 1 })))._tag,
        "BotSecretChangedError",
      );
      yield* secrets.remove({ id: secret.id, version: 2 });
      const gone = "BotSecretNotFoundError";
      assert.strictEqual((yield* Effect.flip(secrets.update(change)))._tag, gone);
      assert.strictEqual((yield* Effect.flip(secrets.remove(change)))._tag, gone);
    }).pipe(Effect.provide(layerSecrets())),
  );

  it.effect("keeps the key of a deleted bot, and gives nothing to one made again", () =>
    Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const secrets = yield* BotSecrets.BotSecrets;
      const hugo = yield* makeBot("Hugo");
      const { secret } = yield* create("SHOP_KEY", only(hugo));
      yield* bots.remove(hugo.id);
      assert.deepStrictEqual(yield* given(hugo), {});
      assert.deepStrictEqual(yield* secretsNow, [{ ...secret, access: NONE }]);

      yield* TestClock.adjust("1 minute");
      const again = yield* makeBot("Hugo");
      assert.strictEqual(again.id, hugo.id);
      assert.deepStrictEqual(yield* given(again), {});
      assert.deepStrictEqual(yield* secretsNow, [{ ...secret, access: NONE }]);
      // Nor can the former one still be chosen.
      const gone = yield* Effect.flip(
        secrets.update({
          id: secret.id,
          version: 1,
          access: only(hugo),
          confirmedRemoving: [],
        }),
      );
      assert.deepInclude(gone, {
        _tag: "BotSecretBotUnavailableError",
        botId: hugo.id,
        reason: "gone",
      });
    }).pipe(Effect.provide(layerSecrets())),
  );

  it.effect("erases a deleted bot's access, so the same date does not bring it back", () =>
    Effect.gen(function* () {
      const secrets = yield* BotSecrets.BotSecrets;
      const hugo = yield* makeBot("Hugo");
      yield* create("SHOP_KEY", only(hugo));
      const erased = yield* secrets.changes.pipe(
        Stream.drop(1),
        Stream.take(1),
        Stream.runDrain,
        Effect.forkChild({ startImmediately: true }),
      );
      yield* (yield* Bots.Bots).remove(hugo.id);
      yield* Fiber.join(erased);
      // The clock of the test stands still: same id, same date.
      const again = yield* makeBot("Hugo");
      assert.strictEqual(again.createdAt, hugo.createdAt);
      assert.deepStrictEqual(yield* given(again), {});
    }).pipe(Effect.provide(layerSecrets())),
  );

  it.effect("gives nothing to a bot made again while no one watched", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const base = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bot-secrets-again-" });
      const { hugo, secret } = yield* Effect.gen(function* () {
        const hugo = yield* makeBot("Hugo");
        return { hugo, secret: (yield* create("SHOP_KEY", only(hugo))).secret };
      }).pipe(Effect.provide(layerSecrets(base)));
      yield* TestClock.adjust("1 minute");
      // The bots alone, as a version without keys has them.
      const again = yield* Effect.gen(function* () {
        yield* (yield* Bots.Bots).remove(hugo.id);
        return yield* makeBot("Hugo");
      }).pipe(
        Effect.provide(
          Bots.layer.pipe(
            Layer.provideMerge(Layer.fresh(ServerConfig.layerTest(process.cwd(), base))),
          ),
        ),
      );
      assert.strictEqual(again.id, hugo.id);
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* given(again), {});
        assert.deepStrictEqual(yield* secretsNow, [{ ...secret, access: NONE }]);
      }).pipe(Effect.provide(layerSecrets(base)));
    }).pipe(Effect.scoped),
  );

  it.effect("gives a bot that cannot be read nothing, and keeps its access for its return", () =>
    Effect.gen(function* () {
      const secrets = yield* BotSecrets.BotSecrets;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const hugo = yield* makeBot("Hugo");
      const nora = yield* makeBot("Nora");
      const { secret } = yield* create("SHOP_KEY", only(hugo));
      yield* create("FOR_ALL", ALL);
      const file = path.join(stateDir, "bot-settings", `${hugo.id}.json`);
      const kept = yield* fs.readFileString(file);
      yield* fs.writeFileString(file, "{");
      assert.deepStrictEqual(yield* given(hugo), {});
      assert.deepStrictEqual((yield* secretsNow)[1]?.access, only(hugo));
      // Another bot can join it, but it cannot be chosen anew.
      const both = { id: secret.id, version: 1, access: only(hugo, nora), confirmedRemoving: [] };
      assert.strictEqual((yield* secrets.update(both))._tag, "saved");
      const error = yield* Effect.flip(create("OTHER_KEY", only(hugo)));
      assert.deepInclude(error, { _tag: "BotSecretBotUnavailableError", reason: "unreadable" });
      yield* fs.writeFileString(file, kept);
      assert.deepStrictEqual(yield* given(hugo), { FOR_ALL: VALUE, SHOP_KEY: VALUE });
    }).pipe(Effect.provide(layerSecrets())),
  );

  it.effect("counts no folder that cannot be a bot's among those a change touches", () =>
    Effect.gen(function* () {
      const secrets = yield* BotSecrets.BotSecrets;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const hugo = yield* makeBot("Hugo");
      const { botsDir } = yield* ServerConfig.ServerConfig;
      yield* fs.copy(path.join(botsDir, hugo.id), path.join(botsDir, "hugo copy"));
      const { secret } = yield* create("SHOP_KEY", ALL);
      const narrowed = { id: secret.id, version: 1, access: NONE };
      const asked = yield* secrets.update({ ...narrowed, confirmedRemoving: [] });
      assert.deepStrictEqual(asked, { _tag: "confirm", removing: [hugo.id] });
      yield* encodeUpdated(asked);
      const saved = yield* secrets.update({ ...narrowed, confirmedRemoving: [hugo.id] });
      assert(saved._tag === "saved");
      assert.deepStrictEqual(saved.effects.removed, [hugo.id]);
      yield* encodeUpdated(saved);
      const other = (yield* create("OTHER_KEY", ALL)).secret;
      const deleted = yield* secrets.remove({ id: other.id, version: 1 });
      assert.deepStrictEqual(deleted.effects.removed, [hugo.id]);
      yield* encodeDeleted(deleted);
    }).pipe(Effect.provide(layerSecrets())),
  );

  it.effect("keeps every choice of bots while their folder is not there", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const base = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bot-secrets-disk-" });
      const { hugo, secret, other, botsDir } = yield* Effect.gen(function* () {
        const hugo = yield* makeBot("Hugo");
        return {
          hugo,
          secret: (yield* create("SHOP_KEY", only(hugo))).secret,
          other: (yield* create("OTHER_KEY", only(hugo))).secret,
          botsDir: (yield* ServerConfig.ServerConfig).botsDir,
        };
      }).pipe(Effect.provide(layerSecrets(base)));
      yield* fs.rename(botsDir, `${botsDir}-away`);
      yield* Effect.gen(function* () {
        const secrets = yield* BotSecrets.BotSecrets;
        assert.deepStrictEqual(yield* given(hugo), {});
        // A change saves the list too: it must not lose the choices either, its own included.
        yield* create("THIRD_KEY", NONE);
        const change = { id: secret.id, version: 1, confirmedRemoving: [] };
        yield* secrets.update({ ...change, description: "The shop" });
        // Nor can two keys take the same name for a bot that is only away.
        const taken = yield* Effect.flip(
          secrets.update({ ...change, id: other.id, name: "SHOP_KEY" }),
        );
        assert.strictEqual(taken._tag, "BotSecretNameTakenError");
      }).pipe(Effect.provide(layerSecrets(base)));
      yield* fs.remove(botsDir, { recursive: true, force: true });
      yield* fs.rename(`${botsDir}-away`, botsDir);
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* given(hugo), { OTHER_KEY: VALUE, SHOP_KEY: VALUE });
      }).pipe(Effect.provide(layerSecrets(base)));
    }).pipe(Effect.scoped),
  );

  it.effect("says once that its list cannot be read, then follows the bots again", () => {
    const lines: Array<string> = [];
    const logger = Logger.make(({ message }) => void lines.push(JSON.stringify(message)));
    const logs = Logger.layer([logger], { mergeWithExisting: false });
    return Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const base = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bot-secrets-log-" });
      const { hugo, file } = yield* Effect.gen(function* () {
        const hugo = yield* makeBot("Hugo");
        yield* makeBot("Nora");
        yield* create("SHOP_KEY", only(hugo));
        return { hugo, file: yield* indexPath };
      }).pipe(Effect.provide(layerSecrets(base)));
      const kept = yield* fs.readFileString(file);
      yield* fs.writeFileString(file, "{ not json");
      lines.length = 0;
      yield* Effect.gen(function* () {
        // Each wait is real too: the list is read from the disk.
        const pass = Effect.andThen(
          TestClock.adjust("1 minute"),
          Effect.sleep("20 millis").pipe(TestClock.withLive),
        );
        yield* Effect.repeat(pass, { times: 9 });
        const said = lines.filter((line) => line.includes("keys"));
        assert.strictEqual(said.length, 1, said.join("\n"));
        yield* (yield* Bots.Bots).remove(hugo.id);
        yield* fs.writeFileString(file, kept);
        yield* Effect.repeat(pass, { times: 2 });
        assert.notInclude(yield* fs.readFileString(file), `"${hugo.id}"`);
      }).pipe(Effect.provide(layerSecrets(base)));
    }).pipe(Effect.scoped, Effect.provide(logs));
  });

  it.effect("says for which bots the provider already sets the same variable", () => {
    const own = ProviderInstanceId.make("claude-own");
    const driver = ProviderDriverKind.make("claudeAgent");
    const settings: DeepPartial<ServerSettings> = {
      providerInstances: {
        [own]: {
          driver,
          environment: [{ name: "SHOP_KEY", value: "", sensitive: true, valueRedacted: true }],
        },
      },
    };
    let isProtected = false;
    const account = BotAccount.layerTest({
      bound: () => false,
      runsAsOwner: () => false,
      release: () => {},
      launch: () => undefined,
      isOn: Effect.sync(() => isProtected),
    });
    return Effect.gen(function* () {
      const bots = yield* Bots.Bots;
      const hugo = yield* bots.create({
        name: "Hugo",
        model: { instanceId: own, model: "made-up-model" },
      });
      const nora = yield* makeBot("Nora");
      assert.deepStrictEqual((yield* create("shop_key", ALL)).secret.overriddenFor, [hugo.id]);
      assert.deepStrictEqual((yield* create("SHOP_KEY", only(nora))).secret.overriddenFor, []);
      assert.deepStrictEqual((yield* create("OTHER_KEY", ALL)).secret.overriddenFor, []);

      // A protected bot gets its key, and none of the provider's variables.
      isProtected = true;
      assert.deepStrictEqual(
        (yield* secretsNow).map(({ overriddenFor }) => overriddenFor),
        [[], [], []],
      );
    }).pipe(Effect.provide(layerSecrets(undefined, settings).pipe(Layer.provide(account))));
  });

  it.effect("sends the list again when a key or a bot changes", () =>
    Effect.gen(function* () {
      const secrets = yield* BotSecrets.BotSecrets;
      const hugo = yield* makeBot("Hugo");
      const until = (isDone: (list: BotSecretList) => boolean) =>
        secrets.list.pipe(
          Stream.takeUntil(isDone),
          Stream.runCollect,
          Effect.forkChild({ startImmediately: true }),
        );
      const added = yield* until((list) => list._tag === "ready" && list.secrets.length === 1);
      yield* create("SHOP_KEY", only(hugo));
      assert.strictEqual((yield* Fiber.join(added)).at(-1)?._tag, "ready");
      const lost = yield* until(
        (list) => list._tag === "ready" && list.secrets[0]?.access.type === "none",
      );
      yield* (yield* Bots.Bots).remove(hugo.id);
      yield* Fiber.join(lost);
    }).pipe(Effect.provide(layerSecrets())),
  );

  it.effect("says a list it cannot read is unreadable, and never writes over it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const secrets = yield* BotSecrets.BotSecrets;
      const hugo = yield* makeBot("Hugo");
      const { secret } = yield* create("SHOP_KEY", ALL);
      const file = yield* indexPath;
      const kept = yield* fs.readFileString(file);
      yield* fs.writeFileString(file, "{ not json");
      assert.deepStrictEqual(yield* listed, { _tag: "unreadable" });
      const version = { id: secret.id, version: 1 };
      const errors = [
        yield* Effect.flip(create("OTHER_KEY", ALL)),
        yield* Effect.flip(secrets.update({ ...version, confirmedRemoving: [] })),
        yield* Effect.flip(secrets.remove(version)),
        yield* Effect.flip(secrets.of(hugo.id)),
      ];
      for (const error of errors) assert.strictEqual(error._tag, "BotSecretStorageError");
      assert.strictEqual(yield* fs.readFileString(file), "{ not json");
      yield* fs.writeFileString(file, kept);
      assert.deepStrictEqual(yield* given(hugo), { SHOP_KEY: VALUE });
    }).pipe(Effect.provide(layerSecrets())),
  );

  it.effect("leaves no value behind when the server stops while it saves one", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const base = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-bot-secrets-stop-" });
      const first = yield* create("SHOP_KEY", ALL).pipe(Effect.provide(layerSecrets(base)));
      const stopsAfterValue = Layer.effect(
        ServerSecretStore.ServerSecretStore,
        Effect.map(ServerSecretStore.ServerSecretStore, (store) =>
          ServerSecretStore.ServerSecretStore.of({
            ...store,
            set: (name, value) => Effect.andThen(store.set(name, value), Effect.die("stopped")),
          }),
        ),
      );
      yield* Effect.gen(function* () {
        const secrets = yield* BotSecrets.BotSecrets;
        const value = Redacted.make(OTHER_VALUE);
        yield* Effect.exit(create("OTHER_KEY", ALL, OTHER_VALUE));
        yield* Effect.exit(
          secrets.update({ id: first.secret.id, version: 1, value, confirmedRemoving: [] }),
        );
        assert.isNotEmpty(yield* filesWith(OTHER_VALUE));
      }).pipe(Effect.provide(layerSecrets(base, {}, stopsAfterValue)));
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* secretsNow, [first.secret]);
        assert.deepStrictEqual(yield* filesWith(OTHER_VALUE), []);
        assert.deepStrictEqual(yield* given(yield* makeBot("Hugo")), { SHOP_KEY: VALUE });
      }).pipe(Effect.provide(layerSecrets(base)));
    }).pipe(Effect.scoped),
  );

  it.effect("does not repeat the value when a request does not read", () =>
    Effect.gen(function* () {
      const request = { name: "SHOP_KEY", description: "", access: ALL, value: VALUE };
      for (const wrong of [
        { ...request, description: "d".repeat(501) },
        { ...request, access: { type: "most" } },
        { ...request, name: 1 },
      ]) {
        const error = yield* Effect.flip(decodeAny(wrong));
        assert.notInclude(`${error.message} ${JSON.stringify(error)}`, VALUE);
      }
    }),
  );

  it.effect("keeps a key listed while its value cannot be removed", () => {
    const keepsValues = Layer.effect(
      ServerSecretStore.ServerSecretStore,
      Effect.map(ServerSecretStore.ServerSecretStore, (store) =>
        ServerSecretStore.ServerSecretStore.of({
          ...store,
          remove: (name) =>
            Effect.fail(
              new ServerSecretStore.SecretStoreRemoveError({ resource: name, cause: "made up" }),
            ),
        }),
      ),
    );
    return Effect.gen(function* () {
      const secrets = yield* BotSecrets.BotSecrets;
      const { secret } = yield* create("SHOP_KEY", ALL);
      const error = yield* Effect.flip(secrets.remove({ id: secret.id, version: 1 }));
      assert.strictEqual(error._tag, "BotSecretStorageError");
      assert.deepStrictEqual(yield* secretsNow, [secret]);
    }).pipe(Effect.provide(layerSecrets(undefined, {}, keepsValues)));
  });

  it.effect(
    "holds a value in one file only the owner reads, and in no answer, error or log",
    () => {
      const lines: Array<string> = [];
      const logger = Logger.make((entry) => {
        lines.push(JSON.stringify(Logger.formatStructured.log(entry)));
      });
      return Effect.gen(function* () {
        const secrets = yield* BotSecrets.BotSecrets;
        const fs = yield* FileSystem.FileSystem;
        const { baseDir, secretsDir } = yield* ServerConfig.ServerConfig;
        const hugo = yield* makeBot("Hugo");
        // What a value looks like changes nothing: an address and a JSON are withheld whole.
        const values = [
          VALUE,
          "postgres://made:up-pass@db.example/shop",
          '{"url":"made-up-json-0003"}',
        ];
        const input = yield* decodeInput({
          name: "KEY_0",
          description: "",
          access: ALL,
          value: VALUE,
        });
        yield* Effect.logInfo("asked", input);
        const answers: Array<string> = [];
        for (const [at, value] of values.entries()) {
          answers.push(yield* encodeCreated(yield* create(`KEY_${at}`, ALL, value)));
        }
        const first = (yield* secretsNow)[0]!;
        answers.push(
          yield* encodeUpdated(
            yield* secrets.update({
              id: first.id,
              version: 1,
              access: NONE,
              confirmedRemoving: [],
            }),
          ),
          yield* encodeList(yield* listed),
          yield* encodeError(yield* Effect.flip(create("KEY_1", ALL, VALUE))),
        );
        yield* Effect.logInfo("given", yield* secrets.of(hugo.id));
        for (const [at, value] of values.entries()) {
          const files = yield* filesWith(value);
          assert.strictEqual(files.length, 1, `${at}`);
          assert.isTrue(`${baseDir}/${files[0]}`.startsWith(secretsDir));
          if (HostProcess.Platform.defaultValue() !== "win32") {
            assert.strictEqual((yield* fs.stat(`${baseDir}/${files[0]}`)).mode & 0o077, 0);
          }
          assert.notInclude(answers.join("\n") + lines.join("\n"), value);
        }
        assert.isNotEmpty(lines);
        // And what logs one all the same has it withheld.
        const mask = yield* LogMask.makeServer;
        for (const value of values)
          assert.strictEqual(mask.text(`a ${value} b`), `a ${WITHHELD} b`);
      }).pipe(
        Effect.provide(
          Layer.provideMerge(layerSecrets(), Logger.layer([logger], { mergeWithExisting: false })),
        ),
      );
    },
  );
});
