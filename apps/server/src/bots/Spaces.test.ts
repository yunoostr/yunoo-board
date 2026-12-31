import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { newPartOfSpace, spaceRepairs } from "@yunoo/client-runtime/state/shared-spaces";
import {
  type Bot,
  BotGroupId,
  BotId,
  EnvironmentId,
  SPACE_IMAGE_MAX_BYTES,
  SPACE_IMAGE_MAX_EDGE,
  SPACES_MAX,
  SpaceId,
} from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as Bots from "./Bots.ts";
import * as Spaces from "./Spaces.ts";

const layerSpaces = (label = "Poterie") =>
  Spaces.layer.pipe(
    Layer.provideMerge(Bots.layer),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provide(SecureRandom.layerWebCrypto),
    Layer.provide(
      Layer.mock(ServerEnvironment.ServerEnvironment)({
        getDescriptor: Effect.succeed({ label } as never),
      }),
    ),
    Layer.provideMerge(
      Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-spaces-test-" })),
    ),
    Layer.provideMerge(NodeServices.layer),
  );

const look = { color: "#3fb8a1", icon: null } as const;
const why = <A, E extends { readonly _tag: string }, R>(asked: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(asked), (error) =>
    "reason" in error ? `${error._tag}:${String(error.reason)}` : error._tag,
  );
const dataUrl = (bytes: Uint8Array) =>
  `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
/** The head of a square PNG, then empty bytes: enough for what the server reads. */
const picture = (edge: number, padding = 0) => {
  const head = Buffer.from("89504e470d0a1a0a0000000d4948445200000000000000000806000000", "hex");
  head.writeUInt32BE(edge, 16);
  head.writeUInt32BE(edge, 20);
  return dataUrl(Buffer.concat([head, Buffer.alloc(padding)]));
};
const files = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const names: ReadonlyArray<string | undefined> =
    yield* (yield* FileSystem.FileSystem).readDirectory(`${stateDir}/space-images`);
  return names;
});
/** The spaces by name, each with its bots, in their order. */
const shown = Effect.gen(function* () {
  const { spaces, bots } = yield* (yield* Spaces.Spaces).list;
  return spaces.map(({ id, name }) => [
    name,
    bots.filter(({ spaceId }) => spaceId === id).map(({ botId }) => botId),
  ]);
});

describe("Spaces", () => {
  it.effect("starts with one space, under the server's own name, and every bot in it", () =>
    Effect.gen(function* () {
      const spaces = yield* Spaces.Spaces;
      const hugo = yield* spaces.createBot({ name: "Hugo" });
      const list = yield* spaces.list;
      assert.lengthOf(list.spaces, 1);
      assert.deepInclude(list.spaces[0], { name: null, isDefault: true });
      assert.deepStrictEqual(list.bots, []);
      assert.strictEqual(yield* spaces.ofBot(hugo.id), list.spaces[0]?.id);
    }).pipe(Effect.provide(layerSpaces())),
  );

  it.effect("creates, renames, moves bots, orders and deletes", () =>
    Effect.gen(function* () {
      const spaces = yield* Spaces.Spaces;
      const hugo = yield* spaces.createBot({ name: "Hugo" });
      const shop = yield* spaces.create({ name: "Boutique", ...look, addBots: [hugo.id] });
      const lea = yield* spaces.createBot({ name: "Léa", spaceId: shop.id });
      assert.deepStrictEqual(yield* shown, [
        [null, []],
        ["Boutique", [hugo.id, lea.id]],
      ]);

      const renamed = yield* spaces.update({
        id: shop.id,
        name: "Atelier",
        icon: "store",
        removeBots: [hugo.id],
      });
      assert.deepInclude(renamed, { name: "Atelier", icon: "store", color: look.color });
      const kiln = yield* spaces.create({ name: "Four", ...look });
      const { spaces: ordered } = yield* spaces.reorder({ ids: [kiln.id, shop.id, kiln.id] });
      assert.deepStrictEqual(
        ordered.map(({ name }) => name),
        ["Four", "Atelier", null],
      );

      // A deleted space gives its bots back to the default one, and says which.
      assert.deepStrictEqual(yield* spaces.remove({ id: shop.id }), { movedBots: [lea.id] });
      assert.deepStrictEqual(yield* shown, [
        ["Four", []],
        [null, []],
      ]);
      assert.strictEqual(yield* why(spaces.remove({ id: shop.id })), "SpaceNotFoundError");
      assert.strictEqual(
        yield* why(spaces.update({ id: shop.id, name: "Back" })),
        "SpaceNotFoundError",
      );
    }).pipe(Effect.provide(layerSpaces())),
  );

  it.effect("refuses a name another space shows, and to delete the default space", () =>
    Effect.gen(function* () {
      const spaces = yield* Spaces.Spaces;
      const own = (yield* spaces.list).spaces[0]!;
      const cafe = yield* spaces.create({ name: "Café", ...look });
      // The server's name is the default space's, which was given none.
      for (const name of ["café", "CAFE\u0301", "poterie"]) {
        assert.strictEqual(
          yield* why(spaces.create({ name, ...look })),
          "SpaceRejectedError:name-taken",
        );
      }
      assert.strictEqual((yield* spaces.update({ id: cafe.id, name: "CAFÉ" })).name, "CAFÉ");
      assert.strictEqual(
        yield* why(spaces.update({ id: cafe.id, name: null })),
        "SpaceRejectedError:name-missing",
      );
      yield* spaces.update({ id: own.id, name: "Maison" });
      yield* spaces.create({ name: "Poterie", ...look });
      assert.strictEqual(
        yield* why(spaces.update({ id: own.id, name: null })),
        "SpaceRejectedError:name-taken",
      );
      assert.strictEqual(yield* why(spaces.remove({ id: own.id })), "SpaceRejectedError:default");
      assert.lengthOf((yield* spaces.list).spaces, 3);
    }).pipe(Effect.provide(layerSpaces())),
  );

  it.effect("stops at the most spaces a server holds", () =>
    Effect.gen(function* () {
      const spaces = yield* Spaces.Spaces;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${SPACES_MAX - 1})
        INSERT INTO spaces (space_id, name, color, position, created_at, updated_at)
        SELECT 'space-' || i, 'Space ' || i, '#3fb8a1', i, '2026-12-29', '2026-12-29' FROM n
      `;
      assert.strictEqual(
        yield* why(spaces.create({ name: "One more", ...look })),
        "SpaceRejectedError:too-many",
      );
    }).pipe(Effect.provide(layerSpaces())),
  );

  it.effect("tells each change to every device, in order", () =>
    Effect.gen(function* () {
      const spaces = yield* Spaces.Spaces;
      const ready = yield* Deferred.make<void>();
      const device = yield* spaces.events.pipe(
        Stream.tap(() => Deferred.succeed(ready, undefined)),
        Stream.map(({ spaces }) => spaces.map(({ name }) => name)),
        Stream.take(4),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Deferred.await(ready);
      const shop = yield* spaces.create({ name: "Boutique", ...look });
      yield* spaces.update({ id: shop.id, name: "Atelier" });
      // Refused, so nothing to tell.
      yield* Effect.flip(spaces.create({ name: "Atelier", ...look }));
      yield* spaces.remove({ id: shop.id });
      assert.deepStrictEqual(yield* Fiber.join(device), [
        [null],
        [null, "Boutique"],
        [null, "Atelier"],
        [null],
      ]);
    }).pipe(Effect.provide(layerSpaces())),
  );

  it.effect("loses none of two devices' changes made at once", () =>
    Effect.gen(function* () {
      const spaces = yield* Spaces.Spaces;
      const team = yield* Effect.forEach(["Hugo", "Léa", "Marc", "Zoé"], (name) =>
        spaces.createBot({ name }),
      );
      const shop = yield* spaces.create({ name: "Boutique", ...look });
      const results = yield* Effect.all(
        [
          ...team.map(({ id }) => spaces.update({ id: shop.id, addBots: [id] })),
          spaces.update({ id: shop.id, icon: "store" }),
          spaces.update({ id: shop.id, color: "#e5534b" }),
          ...["Four", "Four"].map((name) => Effect.exit(spaces.create({ name, ...look }))),
        ],
        { concurrency: "unbounded" },
      );
      assert.lengthOf(results, 8);
      const list = yield* spaces.list;
      assert.deepStrictEqual(
        list.bots,
        team
          .map(({ id }) => ({ botId: id, spaceId: shop.id }))
          .toSorted((a, b) => (a.botId < b.botId ? -1 : 1)),
      );
      assert.deepInclude(
        list.spaces.find(({ id }) => id === shop.id),
        { icon: "store", color: "#e5534b" },
      );
      assert.lengthOf(
        list.spaces.filter(({ name }) => name === "Four"),
        1,
      );
    }).pipe(Effect.provide(layerSpaces())),
  );

  it.effect("takes a bot away only from the space it is still in", () =>
    Effect.gen(function* () {
      const spaces = yield* Spaces.Spaces;
      const hugo = yield* spaces.createBot({ name: "Hugo" });
      const shop = yield* spaces.create({ name: "Boutique", ...look, addBots: [hugo.id] });
      const kiln = yield* spaces.create({ name: "Four", ...look, addBots: [hugo.id] });
      yield* spaces.update({ id: shop.id, removeBots: [hugo.id] });
      assert.strictEqual(yield* spaces.ofBot(hugo.id), kiln.id);
    }).pipe(Effect.provide(layerSpaces())),
  );

  it.effect("makes a bot in the default space when its space is deleted at the same time", () =>
    Effect.gen(function* () {
      const spaces = yield* Spaces.Spaces;
      const bots = yield* Bots.Bots;
      const sql = yield* SqlClient.SqlClient;
      const home = (yield* spaces.list).spaces[0]!.id;
      for (let turn = 0; turn < 10; turn += 1) {
        const shop = yield* spaces.create({ name: "Boutique", ...look });
        const [made] = yield* Effect.all(
          [
            spaces.createBot({ name: `Hugo ${turn}`, spaceId: shop.id }),
            spaces.remove({ id: shop.id }),
          ],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(yield* spaces.ofBot(made.id), home);
      }
      const late = yield* spaces.createBot({ name: "Late", spaceId: SpaceId.make("gone") });
      assert.strictEqual(yield* spaces.ofBot(late.id), home);
      assert.lengthOf((yield* bots.list).bots, 11);
      assert.deepStrictEqual(yield* sql`SELECT * FROM space_bots`, []);
    }).pipe(Effect.provide(layerSpaces())),
  );

  it.effect("keeps where a deleted bot was, for its threads, and never gives it to a new one", () =>
    Effect.gen(function* () {
      const spaces = yield* Spaces.Spaces;
      const bots = yield* Bots.Bots;
      const home = (yield* spaces.list).spaces[0]!.id;
      const kiln = yield* spaces.create({ name: "Four", ...look });
      const shop = yield* spaces.create({ name: "Boutique", ...look });
      const hugo = yield* spaces.createBot({ name: "Hugo", spaceId: shop.id });
      yield* bots.remove(hugo.id);
      assert.strictEqual(yield* spaces.ofBot(hugo.id), shop.id);

      // Moved from a device that had not heard: no error, and it stays where it was.
      yield* spaces.update({ id: kiln.id, addBots: [hugo.id, BotId.make("never-was")] });
      assert.strictEqual(yield* spaces.ofBot(hugo.id), shop.id);
      assert.lengthOf((yield* spaces.list).bots, 1);

      const again = yield* spaces.createBot({ name: "Hugo" });
      assert.strictEqual(again.id, hugo.id);
      assert.strictEqual(yield* spaces.ofBot(again.id), home);
      assert.deepStrictEqual((yield* spaces.list).bots, []);
    }).pipe(Effect.provide(layerSpaces())),
  );

  it.effect("never leaves a new bot the space of one moved and deleted at the same time", () =>
    Effect.gen(function* () {
      const spaces = yield* Spaces.Spaces;
      const bots = yield* Bots.Bots;
      const home = (yield* spaces.list).spaces[0]!.id;
      const shop = yield* spaces.create({ name: "Boutique", ...look });
      let hugo: Bot = yield* spaces.createBot({ name: "Hugo" });
      for (let turn = 0; turn < 10; turn += 1) {
        yield* Effect.all(
          [spaces.update({ id: shop.id, addBots: [hugo.id] }), bots.remove(hugo.id)],
          { concurrency: "unbounded" },
        );
        // The trash names a deleted bot by its time.
        yield* TestClock.adjust("1 second");
        hugo = yield* spaces.createBot({ name: "Hugo" });
        assert.strictEqual(hugo.id, "hugo");
        assert.strictEqual(yield* spaces.ofBot(hugo.id), home);
      }
    }).pipe(Effect.provide(layerSpaces())),
  );

  it.effect("names only the bots there are when a full space is deleted", () =>
    Effect.gen(function* () {
      const spaces = yield* Spaces.Spaces;
      const bots = yield* Bots.Bots;
      const shop = yield* spaces.create({ name: "Boutique", ...look });
      const [hugo, lea] = yield* Effect.all([
        spaces.createBot({ name: "Hugo", spaceId: shop.id }),
        spaces.createBot({ name: "Léa", spaceId: shop.id }),
      ]);
      const group = {
        id: BotGroupId.make("shop"),
        name: "Shop",
        spaceId: shop.id,
        botIds: [hugo.id, lea.id],
      };
      yield* bots.setLayout({ ungrouped: [], groups: [group] });
      yield* bots.remove(hugo.id);
      assert.deepStrictEqual(yield* spaces.remove({ id: shop.id }), { movedBots: [lea.id] });
      assert.deepStrictEqual((yield* spaces.list).bots, []);
      // The order is the owner's: it is not written again.
      assert.deepStrictEqual((yield* bots.layout).groups, [group]);
    }).pipe(Effect.provide(layerSpaces())),
  );

  it.effect("moves no bot when an app without spaces saves the order", () =>
    Effect.gen(function* () {
      const spaces = yield* Spaces.Spaces;
      const bots = yield* Bots.Bots;
      const hugo = yield* spaces.createBot({ name: "Hugo" });
      const lea = yield* spaces.createBot({ name: "Léa" });
      const shop = yield* spaces.create({ name: "Boutique", ...look, addBots: [lea.id] });
      const group = { id: BotGroupId.make("shop"), name: "Shop" };
      yield* bots.setLayout({
        ungrouped: [hugo.id],
        groups: [{ ...group, spaceId: shop.id, botIds: [lea.id] }],
      });
      const before = yield* spaces.list;
      // What 0.9.0 sends: the groups it was sent, without the field it does not know.
      yield* bots.setLayout({
        ungrouped: [],
        groups: [
          { ...group, name: "Vente", botIds: [lea.id, hugo.id] },
          { id: BotGroupId.make("new"), name: "New", botIds: [] },
        ],
      });
      assert.deepStrictEqual((yield* bots.layout).groups, [
        { ...group, name: "Vente", spaceId: shop.id, botIds: [lea.id, hugo.id] },
        { id: BotGroupId.make("new"), name: "New", botIds: [] },
      ]);
      assert.deepStrictEqual(yield* spaces.list, before);
    }).pipe(Effect.provide(layerSpaces())),
  );

  it.effect("keeps a picture until it is replaced, taken away or its space deleted", () =>
    Effect.gen(function* () {
      const spaces = yield* Spaces.Spaces;
      const image = Effect.map(spaces.list, (list) => list.spaces.at(-1)?.image);
      const shop = yield* spaces.create({ name: "Boutique", ...look, image: picture(64) });
      assert.match(shop.image ?? "", /^[0-9a-f]{64}\.png$/);
      assert.strictEqual(yield* image, shop.image);
      assert.deepStrictEqual(yield* files, [shop.image]);

      // A change that does not speak of the picture leaves it, and the same one again is no change.
      const renamed = yield* spaces.update({ id: shop.id, name: "Atelier" });
      assert.strictEqual(renamed.image, shop.image);
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(yield* spaces.update({ id: shop.id, image: picture(64) }), renamed);

      const replaced = yield* spaces.update({ id: shop.id, image: picture(65) });
      assert.notStrictEqual(replaced.image, shop.image);
      assert.deepStrictEqual(yield* files, [replaced.image]);

      // The other space shows the same picture, so it is still there for it.
      const kiln = yield* spaces.create({
        name: "Four",
        icon: "house",
        color: "#4f7d4a",
        image: picture(65),
      });
      const bare = yield* spaces.update({ id: kiln.id, image: null });
      assert.notProperty(bare, "image");
      assert.deepInclude(bare, { icon: "house", color: "#4f7d4a" });
      assert.isUndefined(yield* image);
      assert.deepStrictEqual(yield* files, [replaced.image]);

      yield* spaces.remove({ id: shop.id });
      assert.deepStrictEqual(yield* files, []);
    }).pipe(Effect.provide(layerSpaces())),
  );

  it.effect(
    "refuses a picture too large or that no app opens, and leaves the space as it was",
    () =>
      Effect.gen(function* () {
        const spaces = yield* Spaces.Spaces;
        const shop = yield* spaces.create({ name: "Boutique", ...look, image: picture(64) });
        const before = yield* spaces.list;
        const refused = [
          ["image-too-large", picture(64, SPACE_IMAGE_MAX_BYTES)],
          ["image-too-large", picture(SPACE_IMAGE_MAX_EDGE + 1)],
          ["image-unreadable", dataUrl(Buffer.from("not a picture at all, whatever it says"))],
          ["image-unreadable", dataUrl(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))],
          ["image-unreadable", "data:image/png;base64,"],
          ["image-unreadable", "https://example.com/shop.png"],
        ] as const;
        for (const [reason, image] of refused) {
          const change = { name: "Atelier", image };
          const error = `SpaceRejectedError:${reason}`;
          assert.strictEqual(yield* why(spaces.update({ id: shop.id, ...change })), error);
          assert.strictEqual(yield* why(spaces.create({ ...look, ...change })), error);
        }
        assert.deepStrictEqual(yield* spaces.list, before);
        assert.deepStrictEqual(yield* files, [shop.image]);
      }).pipe(Effect.provide(layerSpaces())),
  );

  it.effect("clears what a crash left behind at the next change", () =>
    Effect.gen(function* () {
      const spaces = yield* Spaces.Spaces;
      const fs = yield* FileSystem.FileSystem;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      yield* fs.makeDirectory(`${stateDir}/space-images`, { recursive: true });
      yield* fs.writeFileString(`${stateDir}/space-images/${"a".repeat(64)}.png.part`, "half");
      yield* fs.writeFileString(`${stateDir}/space-images/${"b".repeat(64)}.png`, "orphan");
      const shop = yield* spaces.create({ name: "Boutique", ...look, image: picture(64) });
      assert.deepStrictEqual(yield* files, [shop.image]);
    }).pipe(Effect.provide(layerSpaces())),
  );
});

/** A server of its own, with one bot. */
const server = (label: string, bot: string) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(layerSpaces(label));
    const spaces = Context.get(context, Spaces.Spaces);
    const { id } = yield* spaces.createBot({ name: bot });
    /** The picture as the server holds it, to send to another one. */
    const imageOf = (name: string) =>
      Effect.gen(function* () {
        const { stateDir } = yield* ServerConfig.ServerConfig;
        const kept = yield* FileSystem.FileSystem;
        return dataUrl(yield* kept.readFile(`${stateDir}/space-images/${name}`));
      }).pipe(Effect.provide(context));
    const environmentId = EnvironmentId.make(label);
    return { environmentId, serverName: label, spaces, bot: id, imageOf };
  });
type Server = Effect.Success<ReturnType<typeof server>>;

/** What an app connected to these servers does, until they agree. Says how many changes it took. */
const repair = Effect.fnUntraced(function* (...servers: ReadonlyArray<Server>) {
  for (let changes = 0; changes < 10;) {
    const live = yield* Effect.forEach(servers, ({ environmentId, serverName, spaces }) =>
      Effect.map(spaces.list, (list) => ({ environmentId, serverName, list })),
    );
    const repairs = spaceRepairs(live);
    if (repairs.length === 0) return changes;
    const at = (id: EnvironmentId) => servers.find(({ environmentId }) => environmentId === id)!;
    for (const each of repairs) {
      const { spaces } = at(each.environmentId);
      if (each.kind === "delete") yield* spaces.remove(each.input);
      else {
        const { image, input } = each;
        const sent = image && { image: yield* at(image.from).imageOf(image.name) };
        yield* spaces.update({ ...input, ...sent });
      }
      changes += 1;
    }
  }
  return yield* Effect.die("The servers never agree.");
});

/** A space of the Mac, "Boutique", that the VPS holds a part of too. */
const sharing = Effect.gen(function* () {
  const mac = yield* server("Mac", "Hugo");
  const vps = yield* server("VPS", "Lea");
  const shop = yield* mac.spaces.create({ name: "Boutique", ...look, addBots: [mac.bot] });
  yield* vps.spaces.create(newPartOfSpace({ ...shop, name: "Boutique" }, [vps.bot]));
  assert.strictEqual(yield* repair(mac, vps), 0);
  const looksOf = Effect.forEach([mac, vps], ({ spaces }) =>
    Effect.map(spaces.list, (list) => {
      const found = list.spaces.find(({ id }) => id === shop.id);
      return found === undefined ? null : [found.name, found.color, found.updatedAt];
    }),
  );
  return { mac, vps, shop, looksOf };
});

describe("a space on two servers", () => {
  it.effect("keeps on each its own bots only", () =>
    Effect.gen(function* () {
      const { mac, vps, shop } = yield* sharing;
      assert.deepStrictEqual((yield* mac.spaces.list).bots, [{ botId: mac.bot, spaceId: shop.id }]);
      assert.deepStrictEqual((yield* vps.spaces.list).bots, [{ botId: vps.bot, spaceId: shop.id }]);
      // Another device did the same at the same time.
      yield* vps.spaces.create(newPartOfSpace({ ...shop, name: "Boutique" }, [vps.bot]));
      assert.lengthOf((yield* vps.spaces.list).spaces, 2);
    }).pipe(Effect.scoped),
  );

  it.effect("ends with one name when it was renamed while a server was away", () =>
    Effect.gen(function* () {
      const { mac, vps, shop, looksOf } = yield* sharing;
      const renamed = yield* mac.spaces.update({ id: shop.id, name: "Atelier" });
      assert.strictEqual(yield* repair(mac, vps), 1);
      const atelier = ["Atelier", look.color, renamed.updatedAt];
      assert.deepStrictEqual(yield* looksOf, [atelier, atelier]);
      // An app that comes back with what it had before is not believed.
      yield* vps.spaces.update({
        id: shop.id,
        name: "Boutique",
        copyOf: shop.updatedAt,
      });
      assert.deepStrictEqual(yield* looksOf, [atelier, atelier]);
    }).pipe(Effect.scoped),
  );

  it.effect("ends the same whichever server comes back first", () =>
    Effect.gen(function* () {
      const outcomes = yield* Effect.forEach([false, true], (reversed) =>
        Effect.gen(function* () {
          const { mac, vps, shop, looksOf } = yield* sharing;
          // Each was changed while the other was away, the VPS last.
          yield* TestClock.adjust("1 second");
          yield* mac.spaces.update({ id: shop.id, name: "Atelier" });
          yield* TestClock.adjust("1 second");
          yield* vps.spaces.update({ id: shop.id, color: "#e5534b" });
          const back = reversed ? [vps, mac] : [mac, vps];
          assert.strictEqual(yield* repair(back[0]!), 0);
          yield* repair(...back);
          const [first, second] = yield* looksOf;
          assert.deepStrictEqual(first, second);
          return first?.slice(0, 2);
        }),
      );
      // The last change wins whole.
      assert.deepStrictEqual(outcomes, [
        ["Boutique", "#e5534b"],
        ["Boutique", "#e5534b"],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("lets the next change win over a server whose clock was far ahead", () =>
    Effect.gen(function* () {
      const { mac, vps, shop, looksOf } = yield* sharing;
      const ahead = "2099-01-01T00:00:00.000Z";
      yield* vps.spaces.update({ id: shop.id, name: "Future", copyOf: ahead });
      // Not repaired yet: the app says which version it knows.
      yield* mac.spaces.update({ id: shop.id, name: "Atelier", after: ahead });
      yield* repair(mac, vps);
      const latest = "2099-01-01T00:00:00.001Z";
      assert.deepStrictEqual(yield* looksOf, [
        ["Atelier", look.color, latest],
        ["Atelier", look.color, latest],
      ]);
      // Repaired, either server knows by itself.
      yield* vps.spaces.update({ id: shop.id, name: "Four" });
      yield* repair(mac, vps);
      assert.deepStrictEqual(
        (yield* looksOf).map((shown) => shown?.[0]),
        ["Four", "Four"],
      );
    }).pipe(Effect.scoped),
  );

  it.effect("is deleted on the server that was away, unless it was changed there since", () =>
    Effect.gen(function* () {
      const { mac, vps, shop, looksOf } = yield* sharing;
      yield* mac.spaces.remove({ id: shop.id });
      yield* repair(mac, vps);
      assert.deepStrictEqual(yield* looksOf, [null, null]);
      assert.deepStrictEqual((yield* vps.spaces.list).bots, []);

      const again = yield* sharing;
      yield* again.mac.spaces.remove({ id: again.shop.id });
      yield* TestClock.adjust("1 second");
      yield* again.vps.spaces.update({ id: again.shop.id, name: "Atelier" });
      assert.strictEqual(yield* repair(again.mac, again.vps), 0);
      assert.deepStrictEqual(
        (yield* again.looksOf).map((shown) => shown?.[0]),
        [undefined, "Atelier"],
      );
      assert.strictEqual(yield* again.vps.spaces.ofBot(again.vps.bot), again.shop.id);

      // A bot put there again brings the space back, for good.
      const [left] = (yield* again.vps.spaces.list).spaces.filter(({ id }) => id === again.shop.id);
      yield* again.mac.spaces.create(
        newPartOfSpace({ ...left!, name: "Atelier" }, [again.mac.bot]),
      );
      assert.strictEqual(yield* repair(again.mac, again.vps), 0);
    }).pipe(Effect.scoped),
  );

  it.effect("gives the picture to the server that joins, and follows its changes", () =>
    Effect.gen(function* () {
      const { mac, vps, shop } = yield* sharing;
      const imagesOf = Effect.forEach([mac, vps], ({ spaces }) =>
        Effect.map(spaces.list, (list) => list.spaces.find(({ id }) => id === shop.id)?.image),
      );
      const { image } = yield* mac.spaces.update({ id: shop.id, image: picture(64) });
      assert.isDefined(image);
      yield* repair(mac, vps);
      assert.deepStrictEqual(yield* imagesOf, [image, image]);
      // The file came too, not only its name.
      assert.strictEqual(yield* vps.imageOf(image!), picture(64));

      // A server that joins has the space before its picture.
      const attic = yield* server("Attic", "Noe");
      const now = (yield* mac.spaces.list).spaces.find(({ id }) => id === shop.id)!;
      yield* attic.spaces.create(newPartOfSpace({ ...now, name: "Boutique" }, [attic.bot]));
      assert.strictEqual(yield* repair(attic, mac, vps), 1);
      assert.strictEqual(yield* attic.imageOf(image!), picture(64));
      assert.deepStrictEqual(yield* imagesOf, [image, image]);

      // Replaced on one, then taken away on another while the first is away.
      yield* TestClock.adjust("1 second");
      yield* vps.spaces.update({ id: shop.id, image: picture(65) });
      yield* repair(mac, vps);
      const [replaced] = yield* imagesOf;
      assert.notStrictEqual(replaced, image);
      assert.deepStrictEqual(yield* imagesOf, [replaced, replaced]);
      yield* mac.spaces.update({ id: shop.id, image: null });
      yield* repair(vps, mac);
      assert.deepStrictEqual(yield* imagesOf, [undefined, undefined]);
    }).pipe(Effect.scoped),
  );

  it.effect("loses no picture to a change made on the server that waits for it", () =>
    Effect.gen(function* () {
      const { mac, vps, shop } = yield* sharing;
      const shopOf = ({ spaces }: Server) =>
        Effect.map(spaces.list, (list) => list.spaces.find(({ id }) => id === shop.id)!);
      yield* mac.spaces.update({ id: shop.id, image: picture(64) });
      const { image, updatedAt } = yield* shopOf(mac);
      assert.isDefined(image);
      yield* vps.spaces.update({ id: shop.id, name: "Atelier", after: updatedAt });
      yield* repair(mac, vps);
      for (const each of [mac, vps]) {
        assert.deepInclude(yield* shopOf(each), { name: "Atelier", image });
        assert.strictEqual(yield* each.imageOf(image!), picture(64));
      }
    }).pipe(Effect.scoped),
  );

  it.effect("takes a picture away everywhere, also from the server that waits for it", () =>
    Effect.gen(function* () {
      const { mac, vps, shop } = yield* sharing;
      const { updatedAt } = yield* mac.spaces.update({ id: shop.id, image: picture(64) });
      yield* vps.spaces.update({ id: shop.id, image: null, after: updatedAt });
      yield* repair(mac, vps);
      for (const { spaces } of [mac, vps]) {
        const { spaces: listed } = yield* spaces.list;
        assert.notProperty(
          listed.find(({ id }) => id === shop.id)!,
          "image",
        );
      }
      // Given again since, with a server that only knows it was taken away.
      const { image } = yield* mac.spaces.update({ id: shop.id, image: picture(64) });
      yield* repair(vps, mac);
      assert.isDefined(image);
      assert.strictEqual(yield* vps.imageOf(image!), picture(64));
    }).pipe(Effect.scoped),
  );

  it.effect("makes a change of what a server that is behind already has", () =>
    Effect.gen(function* () {
      const { mac, vps, shop, looksOf } = yield* sharing;
      const { updatedAt } = yield* mac.spaces.update({ id: shop.id, color: "#e5534b" });
      // Back to the first color, which the VPS never left.
      yield* vps.spaces.update({ id: shop.id, color: look.color, after: updatedAt });
      yield* repair(mac, vps);
      assert.deepStrictEqual(
        (yield* looksOf).map((shown) => shown?.[1]),
        [look.color, look.color],
      );
    }).pipe(Effect.scoped),
  );

  it.effect("keeps its picture when the copy of a change comes without one", () =>
    Effect.gen(function* () {
      const { mac, shop } = yield* sharing;
      const { image } = yield* mac.spaces.update({ id: shop.id, image: picture(64) });
      const later = "2099-01-01T00:00:00.000Z";
      const copied = yield* mac.spaces.update({ id: shop.id, name: "Books", copyOf: later });
      assert.isDefined(image);
      assert.deepStrictEqual([copied.name, copied.image], ["Books", image]);
      assert.strictEqual(yield* mac.imageOf(image!), picture(64));
    }).pipe(Effect.scoped),
  );

  it.effect("shares a server's own space, which keeps the name of the server", () =>
    Effect.gen(function* () {
      const mac = yield* server("Mac", "Hugo");
      const vps = yield* server("VPS", "Lea");
      const home = (yield* mac.spaces.list).spaces[0]!;
      yield* vps.spaces.create(newPartOfSpace({ ...home, name: "Mac" }, [vps.bot]));
      yield* vps.spaces.update({ id: home.id, icon: "house" });
      yield* repair(mac, vps);
      const own = (yield* mac.spaces.list).spaces[0]!;
      assert.deepInclude(own, { name: null, icon: "house", isDefault: true });
      // Renamed, the server is known under its old name on one device: they don't fight over it.
      yield* mac.spaces.update({ id: home.id, icon: "book" });
      yield* repair(mac, vps);
      assert.strictEqual(yield* repair({ ...mac, serverName: "Studio" }, vps), 0);
      // The VPS has the name from before the Mac was renamed. With a color, the app sends the name
      // of now, so the Mac goes on without one of its own.
      const { updatedAt } = (yield* mac.spaces.list).spaces[0]!;
      yield* vps.spaces.update({ id: home.id, name: "Old Mac", copyOf: updatedAt });
      yield* vps.spaces.update({ id: home.id, name: "Mac", color: "#e5534b" });
      yield* repair(mac, vps);
      assert.deepInclude((yield* mac.spaces.list).spaces[0]!, { name: null, color: "#e5534b" });
      // Deleting the VPS's part never reaches the Mac's own space.
      yield* vps.spaces.remove({ id: home.id });
      assert.strictEqual(yield* repair(mac, vps), 0);
      assert.lengthOf((yield* mac.spaces.list).spaces, 1);
    }).pipe(Effect.scoped),
  );
});
