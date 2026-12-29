import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { BotId } from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as Bots from "../bots/Bots.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as BotAppAccess from "./BotAppAccess.ts";

const HUGO = BotId.make("hugo");

/** Bots that exist; the rights' life with their bot is tested with the real ones in the apps toolkit. */
const bots = Layer.mock(Bots.Bots)({
  get: (id) => Effect.succeed({ id, createdAt: "2026-12-23T00:00:00.000Z" } as never),
  events: Stream.empty,
});

const layer = BotAppAccess.layer.pipe(
  Layer.provide(bots),
  Layer.provide(SecureRandom.layerWebCrypto),
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provideMerge(NodeServices.layer),
);

it.effect("keeps a bot's rights per account, at the level last set", () =>
  Effect.gen(function* () {
    const access = yield* BotAppAccess.BotAppAccess;
    yield* access.set(HUGO, "ca_gmail_1", "read");
    yield* access.set(HUGO, "ca_gmail_1", "write");
    yield* access.set(HUGO, "ca_notion_1", "read");
    yield* access.set(HUGO, "ca_notion_1", "none");
    assert.deepStrictEqual([...(yield* access.of(HUGO))], [["ca_gmail_1", "write"]]);
  }).pipe(Effect.provide(layer)),
);

it.effect("lists every right, with those that wait for a bot that cannot be read", () => {
  const at = "2026-12-23T00:00:00.000Z";
  const ids = ["broken", "gone", "hugo", "remade", "unset"].map((id) => BotId.make(id));
  const later = Layer.mock(Bots.Bots)({
    get: (id) => Effect.succeed({ id, createdAt: at } as never),
    list: Effect.succeed({
      bots: [
        { id: "hugo", createdAt: at },
        { id: "remade", createdAt: "2026-12-24T00:00:00.000Z" },
        { id: "unset", createdAt: "2026-12-25T00:00:00.000Z", settingsNotice: "unreadable" },
      ],
      broken: [{ id: "broken" }],
    } as never),
    events: Stream.empty,
  });
  return Effect.gen(function* () {
    const access = yield* BotAppAccess.BotAppAccess;
    for (const id of ids) yield* access.set(id, "ca_1", "read");
    assert.deepStrictEqual(
      (yield* access.all).map((right) => [right.botId, right.waiting]),
      [
        ["broken", true],
        ["hugo", false],
        ["unset", true],
      ],
    );
  }).pipe(
    Effect.provide(
      BotAppAccess.layer.pipe(
        Layer.provide(later),
        Layer.provide(SecureRandom.layerWebCrypto),
        Layer.provideMerge(SqlitePersistence.layerMemory),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  );
});
