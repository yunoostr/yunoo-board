import { assert, it } from "@effect/vitest";
import { BotId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { spaceMates } from "./spaceMates.ts";
import { moveBots } from "./spaceMates.testkit.ts";

const [hugo, lea, nina, zoe] = ["hugo", "lea", "nina", "zoe"].map((id) => BotId.make(id)) as [
  BotId,
  BotId,
  BotId,
  BotId,
];
const matesOf = (bot: BotId | null) =>
  Effect.map(spaceMates(bot), (isMate) => [hugo, lea, nina, zoe].filter(isMate));

it.effect("a bot's mates are the bots of its space, read again after a move", () =>
  Effect.gen(function* () {
    // One space: everyone, a linked environment's bots included.
    assert.deepStrictEqual(yield* matesOf(hugo), [hugo, lea, nina, zoe]);
    assert.deepStrictEqual(yield* matesOf(null), [hugo, lea, nina, zoe]);

    yield* moveBots("shop", nina, zoe);
    assert.deepStrictEqual(yield* matesOf(hugo), [hugo, lea]);
    assert.deepStrictEqual(yield* matesOf(nina), [nina, zoe]);
    assert.deepStrictEqual(yield* matesOf(null), []);

    yield* moveBots("kiln", zoe);
    assert.deepStrictEqual(yield* matesOf(nina), [nina]);
    yield* moveBots(null, nina);
    assert.deepStrictEqual(yield* matesOf(nina), [hugo, lea, nina]);

    // A row left by a deleted space puts its bot in the default one, as in `Spaces`.
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM spaces WHERE space_id = 'kiln'`;
    assert.deepStrictEqual(yield* matesOf(zoe), [hugo, lea, nina, zoe]);
    // An empty space is a second one all the same.
    assert.deepStrictEqual(yield* matesOf(null), []);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);
