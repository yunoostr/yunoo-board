import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  type Bot,
  BotGroupId,
  BotId,
  SPACE_IMAGE_MAX_BYTES,
  SPACE_IMAGE_MAX_EDGE,
  SPACES_MAX,
  SpaceId,
} from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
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

const layerSpaces = () =>
  Spaces.layer.pipe(
    Layer.provideMerge(Bots.layer),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provide(SecureRandom.layerWebCrypto),
    Layer.provide(
      Layer.mock(ServerEnvironment.ServerEnvironment)({
        getDescriptor: Effect.succeed({ label: "Poterie" } as never),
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
  return yield* (yield* FileSystem.FileSystem).readDirectory(`${stateDir}/space-images`);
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
      assert.deepStrictEqual(yield* spaces.remove(shop.id), { movedBots: [lea.id] });
      assert.deepStrictEqual(yield* shown, [
        ["Four", []],
        [null, []],
      ]);
      assert.strictEqual(yield* why(spaces.remove(shop.id)), "SpaceNotFoundError");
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
      assert.strictEqual(yield* why(spaces.remove(own.id)), "SpaceRejectedError:default");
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
      yield* spaces.remove(shop.id);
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
          [spaces.createBot({ name: `Hugo ${turn}`, spaceId: shop.id }), spaces.remove(shop.id)],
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
      assert.deepStrictEqual(yield* spaces.remove(shop.id), { movedBots: [lea.id] });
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

      yield* spaces.remove(shop.id);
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
