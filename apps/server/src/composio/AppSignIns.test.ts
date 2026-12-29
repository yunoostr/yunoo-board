import { assert, it } from "@effect/vitest";
import { type AppConnectionError, BotId } from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as Bots from "../bots/Bots.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AppSignIns from "./AppSignIns.ts";
import * as BotAppAccess from "./BotAppAccess.ts";
import * as ComposioClient from "./ComposioClient.ts";
import { client, FakeComposio, KEY, services } from "./FakeComposio.testkit.ts";

const LEA = BotId.make("lea");
const HUGO = BotId.make("hugo");
/** An expired Notion account of this environment. */
const OLD = "ca_fake000003";

const bot = (id: BotId) => ({ id, createdAt: "2026-12-01T00:00:00.000Z" });
/** What outlives a server: Composio, the data directory and the database. */
const lasting = (fake: FakeComposio) =>
  Layer.mergeAll(SqlitePersistence.layerMemory, SecureRandom.layerWebCrypto).pipe(
    Layer.provideMerge(services(fake)),
  );
const server = ({ appsEnabled = true } = {}) =>
  AppSignIns.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(client(), BotAppAccess.layer)),
    Layer.provide(
      Layer.mergeAll(
        ServerSettings.layerTest({ appsEnabled }),
        Layer.mock(Bots.Bots)({
          list: Effect.succeed({ bots: [bot(LEA), bot(HUGO)], broken: [] } as never),
          get: (id) => Effect.succeed(bot(id) as never),
          events: Stream.empty,
        }),
      ),
    ),
  );
const composio = (accounts: Partial<FakeComposio> = {}) => {
  const fake = new FakeComposio();
  fake.opensAccounts = true;
  return Object.assign(fake, accounts);
};
const status = (fake: FakeComposio, id: string, value: string) => {
  fake.accounts.find((account) => account.id === id)!.status = value;
};
const now = Effect.gen(function* () {
  const list = yield* (yield* AppSignIns.AppSignIns).all.pipe(Stream.runHead);
  return Option.getOrThrow(list).map(({ id, state }) => [id, state]);
});
/** Lets the clock run, then the files be written: those take real time. */
const pass = (duration: Duration.Input) =>
  TestClock.adjust(duration).pipe(
    Effect.andThen(TestClock.withLive(Effect.sleep("60 millis"))),
    // What waited on a file goes on, and may wait on the clock again.
    Effect.andThen(TestClock.adjust("1 millis")),
    Effect.andThen(TestClock.withLive(Effect.sleep("20 millis"))),
  );
const accounts = Effect.gen(function* () {
  const read = yield* (yield* ComposioClient.ComposioClient).accounts;
  return read.accounts
    .filter((account) => account.status !== "connecting")
    .map((account) => [account.id, account.status]);
});
const rights = Effect.gen(function* () {
  const all = yield* (yield* BotAppAccess.BotAppAccess).all;
  return all.map(({ botId, accountId, access }) => [botId, accountId, access]);
});
const reasonOf = <A, R>(effect: Effect.Effect<A, AppConnectionError, R>) =>
  Effect.flip(effect).pipe(Effect.map((error) => error.reason));

it.effect("connects an account once, however often it is asked, and gives it to no bot", () => {
  const fake = composio();
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    const start = signIns.start({ app: "gmail" });
    const [first, second] = yield* Effect.all([start, start], { concurrency: 2 });
    assert.deepStrictEqual(first, {
      id: "ca_new1",
      app: "gmail",
      state: "waiting",
      url: "https://connect.composio.dev/link/lk_fake",
    });
    assert.deepStrictEqual(second, first);
    assert.deepStrictEqual(yield* now, [["ca_new1", "waiting"]]);
    // A read that fails on the way does not end the wait, whatever the reason.
    fake.online = false;
    yield* pass("1 minute");
    fake.online = true;
    fake.key = `${KEY}-old`;
    yield* pass("1 minute");
    fake.key = KEY;
    status(fake, "ca_new1", "ACTIVE");
    yield* pass("2 seconds");
    assert.deepStrictEqual(yield* now, [["ca_new1", "connected"]]);
    assert.deepStrictEqual(yield* accounts, [
      [OLD, "expired"],
      ["ca_new1", "connected"],
    ]);
    assert.deepStrictEqual(yield* rights, []);
    // Asked again, it is another account; how the first one ended leaves the list on its own.
    assert.strictEqual((yield* start).id, "ca_new2");
    assert.deepStrictEqual(yield* now, [["ca_new2", "waiting"]]);
    assert.deepStrictEqual(fake.deleted, []);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect("tells a sign-in left unfinished from one that failed, and leaves nothing behind", () => {
  const fake = composio();
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    yield* signIns.start({ app: "gmail" });
    yield* pass("16 minutes");
    assert.deepStrictEqual(yield* now, [["ca_new1", "unfinished"]]);
    yield* signIns.start({ app: "gmail" });
    status(fake, "ca_new2", "FAILED");
    yield* pass("2 seconds");
    assert.deepStrictEqual(yield* now, [["ca_new2", "failed"]]);
    assert.deepStrictEqual(fake.deleted, ["ca_new1", "ca_new2"]);
    yield* pass("12 minutes");
    assert.deepStrictEqual(yield* now, []);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect("cancels a sign-in, keeps one that was over, and says when it does not know", () => {
  const fake = composio();
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    const start = signIns.start({ app: "gmail" });
    yield* start;
    assert.strictEqual(yield* signIns.cancel("ca_new1"), "canceled");
    assert.deepStrictEqual(fake.deleted, ["ca_new1"]);
    assert.deepStrictEqual(yield* now, []);
    // A second device cancels it too.
    assert.strictEqual(yield* signIns.cancel("ca_new1"), "canceled");

    yield* start;
    status(fake, "ca_new2", "ACTIVE");
    assert.strictEqual(yield* signIns.cancel("ca_new2"), "connected");
    assert.deepStrictEqual(yield* rights, []);

    yield* start;
    fake.online = false;
    assert.strictEqual(yield* signIns.cancel("ca_new3"), "unconfirmed");
    assert.deepStrictEqual(yield* now, []);
    // Finished in the browser all the same: the account is there, and no bot has it.
    status(fake, "ca_new3", "ACTIVE");
    fake.online = true;
    yield* pass("1 minute");
    assert.deepStrictEqual(yield* now, [["ca_new3", "connected"]]);

    yield* start;
    fake.hang = true;
    const canceling = yield* signIns.cancel("ca_new4").pipe(Effect.forkChild);
    yield* pass("1 millis");
    yield* pass("5 seconds");
    assert.strictEqual(yield* Fiber.join(canceling), "unconfirmed");
    // Otherwise it is deleted once Composio answers.
    fake.hang = false;
    yield* pass("2 minutes");
    assert.deepStrictEqual(fake.deleted, ["ca_new1", "ca_new4"]);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect("goes on after a restart, with the same link, and loses no account", () => {
  const fake = composio();
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      yield* (yield* AppSignIns.AppSignIns).start({ app: "gmail" });
      yield* pass("4 seconds");
    }).pipe(Effect.provide(server()));
    assert.deepStrictEqual(fake.deleted, []);
    yield* Effect.gen(function* () {
      const again = yield* (yield* AppSignIns.AppSignIns).start({ app: "gmail" });
      assert.strictEqual(again.id, "ca_new1");
      assert.strictEqual(again.url, fake.linkUrl);
    }).pipe(Effect.provide(server()));
    // Finished while no server ran, long after the link.
    status(fake, "ca_new1", "ACTIVE");
    yield* pass("1 day");
    yield* Effect.gen(function* () {
      yield* pass("1 second");
      assert.deepStrictEqual(yield* now, [["ca_new1", "connected"]]);
      assert.deepStrictEqual(fake.deleted, []);
    }).pipe(Effect.provide(server()));
  }).pipe(Effect.provide(lasting(fake)));
});

it.effect("connects an account again with its own settings, and hands over its bots", () => {
  const fake = composio();
  fake.accounts = fake.accounts.map((account) =>
    account.id === OLD
      ? { ...account, auth_config: { id: "ac_own", is_disabled: false } }
      : account,
  );
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    const access = yield* BotAppAccess.BotAppAccess;
    yield* access.set(LEA, OLD, "write");
    yield* access.set(HUGO, OLD, "read");
    const again = { app: "notion", replaces: OLD };
    yield* signIns.start(again);
    assert.deepStrictEqual(fake.linkedWith, ["ac_own"]);
    // Taken away while the person was in their browser: not given back.
    yield* access.set(HUGO, OLD, "none");
    status(fake, "ca_new1", "ACTIVE");
    // Composio stops answering right after: the bots have the new account already.
    fake.before = (route) => {
      if (route === `GET /connected_accounts/${OLD}`) fake.online = false;
    };
    yield* pass("2 seconds");
    assert.deepStrictEqual(yield* rights, [[LEA, "ca_new1", "write"]]);
    assert.deepStrictEqual(fake.deleted, []);
    fake.before = () => {};
    fake.online = true;
    // Still at Composio, but no longer shown, nor connected a second time.
    assert.deepStrictEqual(yield* accounts, [["ca_new1", "connected"]]);
    assert.strictEqual(yield* reasonOf(signIns.start(again)), "unknown-account");
    yield* pass("1 minute");
    assert.deepStrictEqual(fake.deleted, [OLD]);
    assert.deepStrictEqual(yield* rights, [[LEA, "ca_new1", "write"]]);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect("finishes, after a restart, handing over an account", () => {
  const fake = composio();
  fake.accounts = fake.accounts.map((account) =>
    account.id === OLD
      ? { ...account, auth_config: { id: "ac_own", is_disabled: false } }
      : account,
  );
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      yield* (yield* BotAppAccess.BotAppAccess).set(LEA, OLD, "read");
      yield* (yield* AppSignIns.AppSignIns).start({ app: "notion", replaces: OLD });
      // Handed over, then stopped before that was written down.
      yield* (yield* BotAppAccess.BotAppAccess).move(OLD, "ca_new1");
      status(fake, "ca_new1", "ACTIVE");
    }).pipe(Effect.provide(server()));
    yield* Effect.gen(function* () {
      yield* pass("1 second");
      assert.deepStrictEqual(yield* rights, [[LEA, "ca_new1", "read"]]);
      assert.deepStrictEqual(yield* accounts, [["ca_new1", "connected"]]);
      assert.deepStrictEqual(fake.deleted, [OLD]);
    }).pipe(Effect.provide(server()));
  }).pipe(Effect.provide(lasting(fake)));
});

it.effect("disconnects an account once every bot that loses it was named", () => {
  const fake = composio();
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    const access = yield* BotAppAccess.BotAppAccess;
    yield* access.set(LEA, OLD, "write");
    yield* access.set(HUGO, OLD, "read");
    yield* access.set(HUGO, "ca_other", "read");
    const disconnect = (confirmedBots: ReadonlyArray<BotId>, accountId = OLD) =>
      signIns.disconnect({ accountId, confirmedBots });
    assert.deepStrictEqual(yield* disconnect([LEA]), {
      _tag: "confirm",
      bots: [
        { id: HUGO, access: "read" },
        { id: LEA, access: "write" },
      ],
    });
    // Composio does not answer: the bots keep what they had, as the account.
    fake.online = false;
    assert.strictEqual(yield* reasonOf(disconnect([LEA, HUGO])), "unavailable");
    assert.strictEqual((yield* rights).length, 3);
    fake.online = true;
    // Another environment's account is never deleted from here.
    assert.strictEqual(yield* reasonOf(disconnect([], "ca_fake000004")), "unknown-account");
    assert.deepStrictEqual(fake.deleted, []);
    assert.deepStrictEqual(yield* disconnect([LEA, HUGO]), { _tag: "disconnected" });
    assert.deepStrictEqual(fake.deleted, [OLD]);
    assert.deepStrictEqual(yield* rights, [[HUGO, "ca_other", "read"]]);
    // Nor does it show again when Composio stops answering.
    fake.online = false;
    assert.deepStrictEqual(yield* accounts, []);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect("says why an account cannot be connected, and nothing of Composio's answer", () => {
  const fake = composio();
  const start = (input: { readonly app: string; readonly replaces?: string }) =>
    Effect.flatMap(AppSignIns.AppSignIns, (signIns) => reasonOf(signIns.start(input)));
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      assert.strictEqual(yield* start({ app: "twitter" }), "not-connectable");
      assert.strictEqual(yield* start({ app: "gmail", replaces: OLD }), "unknown-account");
      assert.strictEqual(yield* start({ app: "gmail", replaces: "ca_gone" }), "unknown-account");
      // Another environment's.
      assert.strictEqual(
        yield* start({ app: "gmail", replaces: "ca_fake000004" }),
        "unknown-account",
      );
      fake.linkUrl = "https://connect.composio.dev.example.invalid/link";
      assert.strictEqual(yield* start({ app: "gmail" }), "unavailable");
      fake.failure = { status: 429, code: 0 };
      assert.strictEqual(yield* start({ app: "gmail" }), "limit");
      fake.failure = null;
      fake.key = `${KEY}-old`;
      const signIns = yield* AppSignIns.AppSignIns;
      const error = yield* Effect.flip(signIns.start({ app: "gmail" }));
      assert.deepStrictEqual(Object.keys(error).toSorted(), ["_tag", "reason"]);
      assert.strictEqual(error.reason, "rejected-key");
      assert.deepStrictEqual(yield* now, []);
    }).pipe(Effect.provide(server()));
    fake.key = KEY;
    assert.strictEqual(
      yield* start({ app: "gmail" }).pipe(Effect.provide(server({ appsEnabled: false }))),
      "off",
    );
  }).pipe(Effect.provide(lasting(fake)));
});

it.effect("gives up, days later, on a sign-in it can no longer ask about", () => {
  const fake = composio();
  return Effect.gen(function* () {
    yield* (yield* AppSignIns.AppSignIns).start({ app: "gmail" });
    fake.online = false;
    yield* pass("20 minutes");
    assert.deepStrictEqual(yield* now, [["ca_new1", "unanswered"]]);
    fake.key = null;
    yield* pass("4 days");
    assert.deepStrictEqual(yield* now, []);
    fake.key = KEY;
    fake.online = true;
    yield* pass("2 minutes");
    assert.deepStrictEqual(fake.deleted, []);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});
