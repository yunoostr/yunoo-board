import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { BotId, ThreadId } from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";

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

    // On the last day of a long month, its first calls still count.
    yield* TestClock.adjust("31 days");
    yield* access.begin({ ...call, label: null });
    assert.strictEqual(yield* access.callsSince(0), 2);

    yield* TestClock.adjust("32 days");
    yield* sql`DELETE FROM app_calls WHERE call_id <> ${first}`;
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
