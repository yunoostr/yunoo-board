import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { BotId, BotNotFoundError, ThreadId } from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";

import * as Bots from "../bots/Bots.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as BotAppAccess from "./BotAppAccess.ts";

const HUGO = BotId.make("hugo");

/** Bots by id and when they were made: changing a date stands for deleting and remaking the bot. */
const made = new Map<string, string>();
const bots = Layer.mock(Bots.Bots)({
  get: (id) => {
    const createdAt = made.get(id);
    return createdAt === undefined
      ? Effect.fail(new BotNotFoundError({ id }))
      : Effect.succeed({ createdAt } as never);
  },
});

const layer = BotAppAccess.layer.pipe(
  Layer.provide(bots),
  Layer.provide(SecureRandom.layerWebCrypto),
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provideMerge(NodeServices.layer),
);

it.effect("keeps a bot's rights for that bot only, never for one remade under its name", () =>
  Effect.gen(function* () {
    const access = yield* BotAppAccess.BotAppAccess;
    made.set("hugo", "2026-12-01T00:00:00.000Z");
    yield* access.set(HUGO, "ca_gmail_1", "read");
    yield* access.set(HUGO, "ca_gmail_1", "write");
    yield* access.set(HUGO, "ca_notion_1", "read");
    yield* access.set(HUGO, "ca_notion_1", "none");
    assert.deepStrictEqual([...(yield* access.of(HUGO))], [["ca_gmail_1", "write"]]);

    // Deleted, then made again under the same name: it starts with nothing.
    made.set("hugo", "2026-12-23T00:00:00.000Z");
    assert.strictEqual((yield* access.of(HUGO)).size, 0);
    made.delete("hugo");
    assert.strictEqual((yield* access.of(HUGO)).size, 0);
    const sql = yield* SqlClient.SqlClient;
    assert.deepStrictEqual(yield* sql`SELECT * FROM bot_app_access`, []);
  }).pipe(Effect.provide(layer)),
);

it.effect("traces a call before it ends, keeps a month, and bounds the label", () =>
  Effect.gen(function* () {
    const access = yield* BotAppAccess.BotAppAccess;
    const sql = yield* SqlClient.SqlClient;
    const call = {
      botId: HUGO,
      threadId: ThreadId.make("thread-1"),
      app: "gmail",
      accountId: "ca_gmail_1",
      tool: "GMAIL_FETCH_EMAILS",
      kind: "read",
      label: "x".repeat(200),
    } satisfies BotAppAccess.AppCall;
    const first = yield* access.begin(call);
    const rows = yield* sql<{ result: string; label: string }>`SELECT result, label FROM app_calls`;
    assert.deepStrictEqual(
      rows.map((row) => row.result),
      ["pending"],
    );
    assert.strictEqual(rows[0]?.label.length, 120);
    yield* access.finish(first, "ok");

    yield* TestClock.adjust("31 days");
    yield* access.begin({ ...call, label: null });
    const left = yield* sql<{
      call_id: string;
      result: string;
    }>`SELECT call_id, result FROM app_calls`;
    assert.strictEqual(left.length, 1);
    assert.notStrictEqual(left[0]?.call_id, first);
    assert.strictEqual(left[0]?.result, "pending");
  }).pipe(Effect.provide(layer)),
);
