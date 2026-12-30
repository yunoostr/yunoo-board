import { assert, it } from "@effect/vitest";
import { type AppConnectionError, BotId } from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as Supervisor from "effect/Supervisor";
import * as TestClock from "effect/testing/TestClock";

import * as Bots from "../bots/Bots.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AppSignIns from "./AppSignIns.ts";
import * as AtelierApps from "./AtelierApps.ts";
import * as BotAppAccess from "./BotAppAccess.ts";
import * as ComposioClient from "./ComposioClient.ts";
import { client, FakeComposio, KEY, services } from "./FakeComposio.testkit.ts";

const LEA = BotId.make("lea");
const HUGO = BotId.make("hugo");
/** An expired Notion account of this environment. */
const OLD = "ca_fake000003";

const bot = (id: BotId) => ({ id, createdAt: "2026-12-01T00:00:00.000Z" });
/** Knows when the fibers a test started have nothing left to do but wait for the clock or for it. */
class Background extends Context.Service<Background, { readonly settled: Effect.Effect<void> }>()(
  "yunoo/composio/AppSignIns.test/Background",
) {
  static readonly layer = Layer.unwrap(
    Effect.sync(() => {
      // Running, or waiting on something real: a file, a digest, the body of an answer.
      const busy = new Set<object>();
      let events = 0;
      let onSettled: (() => void) | undefined;
      const look = () => {
        if (busy.size > 0 || onSettled === undefined) return;
        const seen = events;
        // What a fiber did last may wake another one, in a task that is already scheduled.
        setImmediate(() => {
          if (events === seen) onSettled?.();
        });
      };
      const note = (fiber: object, isBusy: boolean) => {
        events += 1;
        if (isBusy) busy.add(fiber);
        else busy.delete(fiber);
        look();
      };
      return Layer.mergeAll(
        Supervisor.layer({
          onStart: (fiber) => note(fiber, true),
          onEnd: (fiber) => note(fiber, false),
          // Effect names what a fiber waits on, except when it is outside of the program.
          onBlock: (fiber, blockedOn) => note(fiber, blockedOn === undefined),
          onUnblock: (fiber) => note(fiber, true),
        }),
        Layer.succeed(Background, {
          settled: Effect.callback<void>((resume) => {
            onSettled = () => {
              onSettled = undefined;
              resume(Effect.void);
            };
            look();
          }),
        }),
      );
    }),
  );
}
/** What outlives a server: Composio, the data directory and the database. */
const lasting = (fake: FakeComposio) =>
  Layer.mergeAll(SqlitePersistence.layerMemory, SecureRandom.layerWebCrypto).pipe(
    Layer.provideMerge(services(fake)),
    Layer.provideMerge(Background.layer),
  );
const server = ({ appsEnabled = true } = {}) =>
  Layer.mergeAll(AppSignIns.layer, AtelierApps.layer).pipe(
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
/** With the settings the expired account was connected with. */
const expired = () => {
  const fake = composio();
  fake.accounts = fake.accounts.map((account) =>
    account.id === OLD
      ? { ...account, auth_config: { id: "ac_own", is_disabled: false } }
      : account,
  );
  return fake;
};
const status = (fake: FakeComposio, id: string, value: string) => {
  fake.accounts.find((account) => account.id === id)!.status = value;
};
const now = Effect.gen(function* () {
  const list = yield* (yield* AppSignIns.AppSignIns).all.pipe(Stream.runHead);
  return Option.getOrThrow(list).map(({ id, state }) => [id, state]);
});
/**
 * Lets the clock run, from one sleep to the next. It stands still while files are written: a sleep
 * that starts after them would otherwise start late, and end after what the test then looks at.
 */
const pass = Effect.fn(function* (duration: Duration.Input) {
  const { settled } = yield* Background;
  const clock = yield* TestClock.testClockWith(Effect.succeed);
  yield* settled;
  const end = clock.currentTimeMillisUnsafe() + Duration.toMillis(duration);
  const nextWake = () => Math.min(end, clock.stateUnsafe().sleeps[0]?.[0] ?? end);
  while (clock.currentTimeMillisUnsafe() < end) {
    yield* clock.setTime(nextWake());
    yield* settled;
  }
});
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
  const fake = expired();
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
  const fake = expired();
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
      assert.strictEqual(yield* start({ app: "supadata" }), "not-connectable");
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

const codes = (id: string, secret: string) => ({
  client_id: Redacted.make(id),
  client_secret: Redacted.make(secret),
});
const CALLBACK = "https://backend.composio.dev/api/v1/auth-apps/add";
const configs = (fake: FakeComposio) =>
  [...fake.ownConfigs].map(([id, given]) => [id, given.client_id, given.client_secret]);

it.effect("connects through the person's own app, and asks for its codes once", () => {
  const fake = composio();
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    assert.deepStrictEqual(yield* signIns.ownApp("twitter"), {
      fields: [
        { name: "client_id", label: "Client ID" },
        { name: "client_secret", label: "Client secret" },
      ],
      callbackUrl: CALLBACK,
      ready: false,
    });
    assert.strictEqual(yield* reasonOf(signIns.ownApp("gmail")), "not-connectable");
    assert.strictEqual(yield* reasonOf(signIns.start({ app: "twitter" })), "codes-needed");
    // A code left out never reaches Composio.
    const half = signIns.start({ app: "twitter", codes: codes("id", " ") });
    assert.strictEqual(yield* reasonOf(half), "refused-codes");
    assert.strictEqual(fake.requests.filter((each) => each === "POST /auth_configs").length, 0);

    // The codes are given, but not the way to the sign-in: they are not asked for again.
    fake.before = (route) => {
      if (route !== "POST /connected_accounts/link") return;
      fake.before = () => {};
      fake.failure = { status: 503, code: 1 };
    };
    const given = signIns.start({ app: "twitter", codes: codes(" id ", "s3cret\n") });
    assert.strictEqual(yield* reasonOf(given), "unavailable");
    fake.failure = null;
    assert.deepStrictEqual(fake.ownConfigs.get("ac_own1"), {
      oauth_redirect_uri: CALLBACK,
      client_id: "id",
      client_secret: "s3cret",
    });
    assert.strictEqual((yield* signIns.ownApp("twitter")).ready, true);
    // Left unfinished, then again: the same codes.
    yield* signIns.start({ app: "twitter" });
    yield* pass("16 minutes");
    yield* signIns.start({ app: "twitter" });
    status(fake, "ca_new2", "ACTIVE");
    yield* pass("2 seconds");
    assert.deepStrictEqual(yield* now, [["ca_new2", "connected"]]);
    // Another account, then the first goes: the second still needs the codes.
    yield* signIns.start({ app: "twitter" });
    status(fake, "ca_new3", "ACTIVE");
    yield* pass("2 seconds");
    assert.deepStrictEqual(fake.linkedWith, ["ac_own1", "ac_own1", "ac_own1"]);
    yield* signIns.disconnect({ accountId: "ca_new2", confirmedBots: [] });
    assert.deepStrictEqual(configs(fake), [["ac_own1", "id", "s3cret"]]);
    // They go with the last one, and stay known when Composio could not delete them.
    fake.before = (route) => {
      fake.failure = route.startsWith("DELETE /auth_configs") ? { status: 503, code: 0 } : null;
    };
    const last = { confirmedBots: [], confirmedCodes: true };
    yield* signIns.disconnect({ accountId: "ca_new3", ...last });
    assert.strictEqual((yield* signIns.ownApp("twitter")).ready, true);
    fake.before = () => {};
    fake.failure = null;
    yield* signIns.start({ app: "twitter" });
    // Even when it goes before the server saw it connected.
    status(fake, "ca_new4", "ACTIVE");
    yield* signIns.disconnect({ accountId: "ca_new4", ...last });
    assert.deepStrictEqual(configs(fake), []);
    assert.strictEqual((yield* signIns.ownApp("twitter")).ready, false);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect("replaces wrong codes, and keeps the bots of an account signed in with new ones", () => {
  const fake = composio();
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    const access = yield* BotAppAccess.BotAppAccess;
    yield* signIns.start({ app: "twitter", codes: codes("id", "wrong") });
    status(fake, "ca_new1", "FAILED");
    yield* pass("2 seconds");
    assert.deepStrictEqual(yield* now, [["ca_new1", "failed"]]);
    yield* signIns.start({ app: "twitter", codes: codes("id", "right") });
    assert.deepStrictEqual(configs(fake), [["ac_own2", "id", "right"]]);
    status(fake, "ca_new2", "ACTIVE");
    yield* pass("2 seconds");
    yield* access.set(LEA, "ca_new2", "read");
    status(fake, "ca_new2", "EXPIRED");
    // The account still holds the former codes until the new one takes its place.
    yield* signIns.start({ app: "twitter", replaces: "ca_new2", codes: codes("id", "renewed") });
    assert.strictEqual(fake.ownConfigs.size, 2);
    status(fake, "ca_new3", "ACTIVE");
    yield* pass("2 seconds");
    assert.deepStrictEqual(yield* rights, [[LEA, "ca_new3", "read"]]);
    assert.deepStrictEqual(configs(fake), [["ac_own3", "id", "renewed"]]);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

/** An account of the same Composio project that Yunoo did not connect here. */
const elsewhere = (id: string, config: string, more: { readonly shared?: true } = {}) => ({
  id,
  status: "ACTIVE",
  user_id: "env-b",
  toolkit: { slug: "twitter" },
  auth_config: { id: config, is_disabled: false },
  ...more,
});
/** Connects an account with codes given here, and answers with what the page then says of them. */
const connectWithCodes = Effect.fn(function* (fake: FakeComposio, given: string) {
  const signIns = yield* AppSignIns.AppSignIns;
  const { id } = yield* signIns.start({ app: "twitter", codes: codes("id", given) });
  status(fake, id, "ACTIVE");
  yield* pass("2 seconds");
  return id;
});
const onX = (fake: FakeComposio) =>
  fake.accounts.filter(({ toolkit }) => toolkit.slug === "twitter");
const readAgain = Effect.gen(function* () {
  const client = yield* ComposioClient.ComposioClient;
  return { accounts: yield* client.check(KEY), apps: yield* client.checkApps(KEY) };
});
const promised = Effect.gen(function* () {
  yield* accounts;
  return (yield* (yield* AppSignIns.AppSignIns).ownApp("twitter")).codesGoWith;
});

it.effect("never deletes codes it did not give to Composio", () => {
  const fake = composio();
  fake.ownConfigs.set("ac_elsewhere", { client_id: "id", client_secret: "theirs" });
  // Even when no one else seems to use them.
  fake.accounts = [{ ...elsewhere("ca_mine", "ac_elsewhere"), user_id: "env-a" }];
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    // Codes given here, and never used: nobody is told that they go, so they stay as well.
    const { id } = yield* signIns.start({ app: "twitter", codes: codes("id", "s3cret") });
    yield* signIns.cancel(id);
    assert.strictEqual(yield* promised, undefined);
    yield* signIns.disconnect({ accountId: "ca_mine", confirmedBots: [] });
    assert.deepStrictEqual(fake.accounts, []);
    assert.deepStrictEqual(configs(fake), [
      ["ac_elsewhere", "id", "theirs"],
      ["ac_own1", "id", "s3cret"],
    ]);
    assert.strictEqual((yield* signIns.ownApp("twitter")).ready, true);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect.each([
  [
    "another environment uses",
    (fake) => fake.accounts.push(elsewhere("ca_other", "ac_own1")),
    (fake) => (fake.accounts = fake.accounts.filter(({ id }) => id !== "ca_other")),
  ],
  [
    "a shared account uses",
    (fake) => fake.accounts.push(elsewhere("ca_other", "ac_own1", { shared: true })),
    (fake) => (fake.accounts = fake.accounts.filter(({ id }) => id !== "ca_other")),
  ],
  [
    "Composio did not list all the users of",
    (fake) => (fake.moreUsers = "next"),
    (fake) => (fake.moreUsers = null),
  ],
  [
    "Composio cannot name the users of",
    (fake) =>
      (fake.before = (route) => {
        fake.failure = route === "GET /connected_accounts" ? { status: 503, code: 0 } : null;
      }),
    (fake) => {
      fake.before = () => {};
      fake.failure = null;
    },
  ],
] satisfies ReadonlyArray<
  readonly [string, (fake: FakeComposio) => void, (fake: FakeComposio) => void]
>)("keeps codes that %s, and deletes them once it is sure", ([, use, free]) => {
  const fake = composio();
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    const first = yield* connectWithCodes(fake, "s3cret");
    assert.strictEqual(yield* promised, first);
    use(fake);
    assert.strictEqual(yield* promised, undefined);
    yield* signIns.disconnect({ accountId: first, confirmedBots: [] });
    assert.deepStrictEqual(configs(fake), [["ac_own1", "id", "s3cret"]]);
    free(fake);
    // They serve the next account, and go with it.
    const { id } = yield* signIns.start({ app: "twitter" });
    status(fake, id, "ACTIVE");
    yield* pass("2 seconds");
    assert.strictEqual(yield* promised, id);
    yield* signIns.disconnect({ accountId: id, confirmedBots: [], confirmedCodes: true });
    assert.deepStrictEqual(configs(fake), []);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect("deletes former codes with the last account that uses them, after a restart too", () => {
  const fake = composio();
  return Effect.gen(function* () {
    const [first, second] = yield* Effect.gen(function* () {
      const ids = [yield* connectWithCodes(fake, "former"), yield* connectWithCodes(fake, "new")];
      // The first account still uses the former ones.
      assert.strictEqual(fake.ownConfigs.size, 2);
      assert.strictEqual(yield* promised, undefined);
      return ids;
    }).pipe(Effect.provide(server()));
    yield* Effect.gen(function* () {
      const signIns = yield* AppSignIns.AppSignIns;
      yield* signIns.disconnect({ accountId: first!, confirmedBots: [] });
      assert.deepStrictEqual(configs(fake), [["ac_own2", "id", "new"]]);
      // The key goes and comes back: the codes made here are still known.
      const client = yield* ComposioClient.ComposioClient;
      yield* client.forget;
      yield* client.adopt(KEY, yield* readAgain);
      assert.strictEqual(yield* promised, second);
      yield* signIns.disconnect({ accountId: second!, confirmedBots: [], confirmedCodes: true });
      assert.deepStrictEqual(configs(fake), []);
    }).pipe(Effect.provide(server()));
  }).pipe(Effect.provide(lasting(fake)));
});

it.effect("says that the codes go while a new sign-in to their only account is under way", () => {
  const fake = composio();
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    const access = yield* BotAppAccess.BotAppAccess;
    const id = yield* connectWithCodes(fake, "s3cret");
    yield* access.set(LEA, id, "read");
    status(fake, id, "EXPIRED");
    const again = yield* signIns.start({ app: "twitter", replaces: id });
    assert.strictEqual(yield* promised, id);
    // A page that did not say it is asked to, before anything changes.
    const untold = yield* signIns.disconnect({ accountId: id, confirmedBots: [LEA] });
    const bots = [{ id: LEA, access: "read" as const }];
    assert.deepStrictEqual(untold, { _tag: "confirm", bots, codesGo: true });
    assert.deepStrictEqual(yield* rights, [[LEA, id, "read"]]);
    assert.deepInclude(yield* now, [again.id, "waiting"]);
    assert.deepStrictEqual(fake.deleted, []);

    const told = { accountId: id, confirmedBots: [LEA], confirmedCodes: true };
    assert.deepStrictEqual(yield* signIns.disconnect(told), { _tag: "disconnected" });
    assert.deepStrictEqual(onX(fake), []);
    assert.deepStrictEqual(configs(fake), []);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

/** Composio does not say who uses the codes, until it is `back`. */
const silentOnUsers = (fake: FakeComposio) => {
  fake.before = (route) => {
    fake.failure = route === "GET /connected_accounts" ? { status: 503, code: 0 } : null;
  };
  return () => {
    fake.before = () => {};
    fake.failure = null;
  };
};

it.effect("asks again when the page could not say that the codes go", () => {
  const fake = composio();
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    const id = yield* connectWithCodes(fake, "s3cret");
    const back = silentOnUsers(fake);
    assert.strictEqual((yield* signIns.ownApp("twitter")).codesGoWith, undefined);
    back();
    const disconnect = signIns.disconnect({ accountId: id, confirmedBots: [] });
    assert.deepStrictEqual(yield* disconnect, { _tag: "confirm", bots: [], codesGo: true });
    assert.deepStrictEqual(fake.deleted, []);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect.each([["the same key"], ["a key given again"]])(
  "disconnects without the codes when Composio says nothing of them, with %s",
  ([key]) => {
    const fake = composio();
    return Effect.gen(function* () {
      const signIns = yield* AppSignIns.AppSignIns;
      const id = yield* connectWithCodes(fake, "s3cret");
      if (key === "a key given again") {
        const client = yield* ComposioClient.ComposioClient;
        yield* client.forget;
        yield* client.adopt(KEY, yield* readAgain);
      }
      const back = silentOnUsers(fake);
      // Composio answers again as soon as the account is gone.
      const { before } = fake;
      fake.before = (route) => (route.startsWith("DELETE") ? back() : before(route));
      const disconnect = signIns.disconnect({ accountId: id, confirmedBots: [] });
      assert.deepStrictEqual(yield* disconnect, { _tag: "disconnected" });
      assert.deepStrictEqual(onX(fake), []);
      assert.deepStrictEqual(configs(fake), [["ac_own1", "id", "s3cret"]]);
      // Still known: they serve the next account, and are not asked for.
      assert.strictEqual((yield* signIns.ownApp("twitter")).ready, true);
      yield* signIns.start({ app: "twitter" });
      assert.strictEqual(fake.linkedWith.at(-1), "ac_own1");
    }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
  },
);

it.effect("says that the codes go, whoever still uses former ones", () => {
  const fake = composio();
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    const first = yield* connectWithCodes(fake, "former");
    fake.accounts.push(elsewhere("ca_other", "ac_own1"));
    const second = yield* connectWithCodes(fake, "new");
    yield* signIns.disconnect({ accountId: first, confirmedBots: [] });
    assert.strictEqual(yield* promised, second);
    yield* signIns.disconnect({ accountId: second, confirmedBots: [], confirmedCodes: true });
    assert.deepStrictEqual(configs(fake), [["ac_own1", "id", "former"]]);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect("asks for the codes again once they are gone from Composio", () => {
  const fake = composio();
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    const { id } = yield* signIns.start({ app: "twitter", codes: codes("id", "secret") });
    assert.strictEqual(yield* signIns.cancel(id), "canceled");
    assert.strictEqual((yield* signIns.ownApp("twitter")).ready, true);
    fake.ownConfigs.clear();
    assert.strictEqual(yield* reasonOf(signIns.start({ app: "twitter" })), "codes-needed");
    assert.strictEqual((yield* signIns.ownApp("twitter")).ready, false);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect("keeps the codes out of its errors and of its file", () => {
  const fake = composio();
  return Effect.gen(function* () {
    const composioClient = yield* ComposioClient.ComposioClient;
    const refused = yield* Effect.flip(
      composioClient.connect("twitter", { codes: codes("refused", "s3cret") }),
    );
    assert.strictEqual(refused.reason, "refused-codes");
    assert.strictEqual(refused.cause, undefined);
    fake.online = false;
    const cut = yield* Effect.flip(
      composioClient.connect("twitter", { codes: codes("id", "s3cret") }),
    );
    assert.strictEqual(cut.reason, "unavailable");
    fake.online = true;
    yield* composioClient.connect("twitter", { codes: codes("id-of-mine", "s3cret") });
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const files = yield* FileSystem.FileSystem;
    const written = yield* files.readFileString(`${stateDir}/composio.json`);
    assert.include(written, "ac_own");
    assert.notInclude(written, "s3cret");
    assert.notInclude(written, "id-of-mine");
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect("applies less access asked on a replaced account to the one that took its place", () => {
  const fake = expired();
  const set = (botId: BotId, access: "read" | "write" | "none", accountId = OLD) =>
    Effect.flatMap(AtelierApps.AtelierApps, (apps) => apps.setAccess({ botId, accountId, access }));
  const refused = (botId: BotId, access: "read" | "write") =>
    Effect.flip(set(botId, access)).pipe(Effect.map((error) => error.reason));
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const access = yield* BotAppAccess.BotAppAccess;
      yield* access.set(LEA, OLD, "write");
      yield* access.set(HUGO, OLD, "write");
      yield* (yield* AppSignIns.AppSignIns).start({ app: "notion", replaces: OLD });
      status(fake, "ca_new1", "ACTIVE");
      yield* pass("2 seconds");
      assert.deepStrictEqual(yield* now, [["ca_new1", "connected"]]);
      assert.deepStrictEqual(fake.deleted, [OLD]);
      // The key goes and comes back: what took whose place does not depend on it.
      const client = yield* ComposioClient.ComposioClient;
      yield* client.forget;
      yield* client.adopt(KEY, { accounts: [], apps: null });
    }).pipe(Effect.provide(server()));
    // Long after, and after a restart, a page still shows the former account.
    yield* Effect.gen(function* () {
      const signIns = yield* AppSignIns.AppSignIns;
      assert.deepStrictEqual(yield* set(LEA, "none"), [{ id: HUGO, access: "write" }]);
      assert.deepStrictEqual(yield* rights, [[HUGO, "ca_new1", "write"]]);
      assert.deepStrictEqual(yield* set(HUGO, "read"), [{ id: HUGO, access: "read" }]);
      assert.deepStrictEqual(yield* rights, [[HUGO, "ca_new1", "read"]]);
      // More than what the bot has is refused.
      assert.strictEqual(yield* refused(HUGO, "write"), "unknown-account");
      assert.strictEqual(yield* refused(LEA, "read"), "unknown-account");
      const disconnect = signIns.disconnect({ accountId: OLD, confirmedBots: [LEA, HUGO] });
      assert.strictEqual(yield* reasonOf(disconnect), "unknown-account");
      const again = signIns.start({ app: "notion", replaces: OLD });
      assert.strictEqual(yield* reasonOf(again), "unknown-account");
      assert.deepStrictEqual(yield* rights, [[HUGO, "ca_new1", "read"]]);
      // Its own page still gives.
      yield* set(HUGO, "write", "ca_new1");
      assert.deepStrictEqual(yield* rights, [[HUGO, "ca_new1", "write"]]);
    }).pipe(Effect.provide(server()));
  }).pipe(Effect.provide(lasting(fake)));
});

it.effect("does not disconnect an account whose new sign-in may be over", () => {
  const fake = expired();
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    const access = yield* BotAppAccess.BotAppAccess;
    yield* access.set(LEA, OLD, "write");
    const disconnect = signIns.disconnect({ accountId: OLD, confirmedBots: [LEA] });
    yield* signIns.start({ app: "notion", replaces: OLD });
    // Finished in the browser, and Composio cannot say so yet.
    status(fake, "ca_new1", "ACTIVE");
    fake.before = (route) => {
      fake.failure = route.endsWith("/ca_new1") ? { status: 503, code: 0 } : null;
    };
    assert.strictEqual(yield* reasonOf(disconnect), "unavailable");
    assert.deepStrictEqual(yield* rights, [[LEA, OLD, "write"]]);
    assert.deepStrictEqual(fake.deleted, []);
    fake.before = () => {};
    fake.failure = null;
    yield* pass("1 minute");
    assert.deepStrictEqual(yield* rights, [[LEA, "ca_new1", "write"]]);
    assert.strictEqual(yield* reasonOf(disconnect), "unknown-account");
    // Said to be disconnected, it leaves no right anywhere.
    const last = signIns.disconnect({ accountId: "ca_new1", confirmedBots: [LEA] });
    assert.deepStrictEqual(yield* last, { _tag: "disconnected" });
    assert.deepStrictEqual(yield* rights, []);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect("hands over no bot of an account while it is being disconnected", () => {
  const fake = expired();
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    const access = yield* BotAppAccess.BotAppAccess;
    yield* access.set(LEA, OLD, "write");
    fake.hang = `DELETE /connected_accounts/${OLD}`;
    const disconnecting = yield* signIns
      .disconnect({ accountId: OLD, confirmedBots: [LEA] })
      .pipe(reasonOf, Effect.forkChild);
    yield* pass("1 millis");
    yield* signIns.start({ app: "notion", replaces: OLD });
    status(fake, "ca_new1", "ACTIVE");
    yield* pass("4 seconds");
    const meanwhile = yield* rights;
    // It did not go through: the new sign-in takes over from there.
    fake.hang = false;
    yield* pass("20 seconds");
    assert.strictEqual(yield* Fiber.join(disconnecting), "unavailable");
    assert.deepStrictEqual(meanwhile, [[LEA, OLD, "write"]]);
    yield* pass("2 seconds");
    assert.deepStrictEqual(yield* rights, [[LEA, "ca_new1", "write"]]);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect("asks again about a sign-in after a long stop, however the first answer fails", () => {
  const fake = composio();
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      yield* (yield* AppSignIns.AppSignIns).start({ app: "gmail" });
    }).pipe(Effect.provide(server()));
    status(fake, "ca_new1", "ACTIVE");
    yield* TestClock.adjust("5 days");
    fake.online = false;
    yield* Effect.gen(function* () {
      yield* pass("1 second");
      assert.deepStrictEqual(yield* now, [["ca_new1", "unanswered"]]);
      fake.online = true;
      yield* pass("1 minute");
      assert.deepStrictEqual(yield* now, [["ca_new1", "connected"]]);
    }).pipe(Effect.provide(server()));
  }).pipe(Effect.provide(lasting(fake)));
});

it.effect("keeps the bots where a first sign-in put them when a second one comes after it", () => {
  const fake = expired();
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    const access = yield* BotAppAccess.BotAppAccess;
    yield* access.set(LEA, OLD, "write");
    yield* signIns.start({ app: "notion", replaces: OLD });
    // Finished, then given up on while Composio cannot say so; asked for a second time.
    status(fake, "ca_new1", "ACTIVE");
    fake.before = (route) => {
      fake.failure = route.endsWith("/ca_new1") ? { status: 503, code: 0 } : null;
    };
    assert.strictEqual(yield* signIns.cancel("ca_new1"), "unconfirmed");
    yield* signIns.start({ app: "notion", replaces: OLD });
    fake.before = () => {};
    fake.failure = null;
    yield* pass("1 minute");
    assert.deepStrictEqual(yield* rights, [[LEA, "ca_new1", "write"]]);
    status(fake, "ca_new2", "ACTIVE");
    yield* pass("2 seconds");
    // One more account, with no bot.
    assert.deepStrictEqual(yield* rights, [[LEA, "ca_new1", "write"]]);
    assert.deepStrictEqual(fake.deleted, [OLD]);
    const { setAccess } = yield* AtelierApps.AtelierApps;
    assert.deepStrictEqual(yield* setAccess({ botId: LEA, accountId: OLD, access: "none" }), []);
    assert.deepStrictEqual(yield* rights, []);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect("gives no bot to a new account while it is being disconnected", () => {
  const fake = expired();
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    const access = yield* BotAppAccess.BotAppAccess;
    yield* access.set(LEA, OLD, "write");
    yield* signIns.start({ app: "notion", replaces: OLD });
    status(fake, "ca_new1", "ACTIVE");
    const held = yield* Deferred.make<void>();
    fake.through = (route, answer) =>
      route === "DELETE /connected_accounts/ca_new1"
        ? Effect.andThen(Deferred.await(held), answer)
        : answer;
    const disconnecting = yield* signIns
      .disconnect({ accountId: "ca_new1", confirmedBots: [] })
      .pipe(Effect.forkChild);
    yield* pass("4 seconds");
    yield* Deferred.succeed(held, undefined);
    assert.deepStrictEqual(yield* Fiber.join(disconnecting), { _tag: "disconnected" });
    yield* pass("2 minutes");
    assert.deepStrictEqual(yield* rights, [[LEA, OLD, "write"]]);
    assert.deepStrictEqual(fake.deleted, ["ca_new1"]);
    // The person did it: nothing says that the sign-in failed.
    assert.deepStrictEqual(yield* now, []);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect("gives no bot to an account Composio described before it was disconnected", () => {
  const fake = expired();
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    const access = yield* BotAppAccess.BotAppAccess;
    yield* access.set(LEA, OLD, "write");
    yield* signIns.start({ app: "notion", replaces: OLD });
    status(fake, "ca_new1", "ACTIVE");
    const held = yield* Deferred.make<void>();
    let isFirst = true;
    fake.through = (route, answer) => {
      if (route !== "GET /connected_accounts/ca_new1" || !isFirst) return answer;
      isFirst = false;
      return Effect.tap(answer, () => Deferred.await(held));
    };
    yield* pass("2 seconds");
    yield* signIns.disconnect({ accountId: "ca_new1", confirmedBots: [] });
    yield* Deferred.succeed(held, undefined);
    yield* pass("2 seconds");
    assert.deepStrictEqual(yield* rights, [[LEA, OLD, "write"]]);
    assert.deepStrictEqual(fake.deleted, ["ca_new1"]);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect(
  "keeps the former account until its bots have left it, whatever connects meanwhile",
  () => {
    const fake = expired();
    return Effect.gen(function* () {
      const signIns = yield* AppSignIns.AppSignIns;
      const access = yield* BotAppAccess.BotAppAccess;
      const sql = yield* SqlClient.SqlClient;
      yield* access.set(LEA, OLD, "write");
      // The database refuses to hand the bots over.
      yield* sql`
      CREATE TRIGGER refuse BEFORE DELETE ON bot_app_access
      BEGIN SELECT RAISE(ABORT, 'refused'); END
    `;
      const start = signIns.start({ app: "notion", replaces: OLD });
      yield* start;
      status(fake, "ca_new1", "ACTIVE");
      fake.before = (route) => {
        fake.failure = route.endsWith("/ca_new1") ? { status: 503, code: 0 } : null;
      };
      assert.strictEqual(yield* signIns.cancel("ca_new1"), "unconfirmed");
      yield* start;
      fake.before = () => {};
      fake.failure = null;
      yield* pass("62 seconds");
      status(fake, "ca_new2", "ACTIVE");
      yield* pass("2 seconds");
      assert.deepStrictEqual(yield* now, [["ca_new2", "connected"]]);
      assert.deepStrictEqual(yield* rights, [[LEA, OLD, "write"]]);
      assert.deepStrictEqual(fake.deleted, []);
      yield* sql`DROP TRIGGER refuse`;
      yield* pass("62 seconds");
      assert.deepStrictEqual(yield* rights, [[LEA, "ca_new1", "write"]]);
      assert.deepStrictEqual(fake.deleted, [OLD]);
    }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
  },
);

it.effect("keeps an account that has its bots already, even when it expired during a stop", () => {
  const fake = expired();
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const access = yield* BotAppAccess.BotAppAccess;
      yield* access.set(LEA, OLD, "read");
      yield* (yield* AppSignIns.AppSignIns).start({ app: "notion", replaces: OLD });
      // Handed over, then stopped before the sign-in was said to be over.
      yield* (yield* ComposioClient.ComposioClient).replace(OLD, "ca_new1");
      yield* access.move(OLD, "ca_new1");
      status(fake, "ca_new1", "EXPIRED");
    }).pipe(Effect.provide(server()));
    yield* Effect.gen(function* () {
      yield* pass("1 second");
      assert.deepStrictEqual(yield* rights, [[LEA, "ca_new1", "read"]]);
      assert.deepStrictEqual(yield* accounts, [["ca_new1", "expired"]]);
      assert.deepStrictEqual(fake.deleted, [OLD]);
    }).pipe(Effect.provide(server()));
  }).pipe(Effect.provide(lasting(fake)));
});

it.effect("says nothing of a sign-in whose account the person disconnects meanwhile", () => {
  const fake = expired();
  return Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    yield* signIns.start({ app: "notion", replaces: OLD });
    status(fake, "ca_new1", "ACTIVE");
    // Gone at Composio, whose answer is slow to come.
    const held = yield* Deferred.make<void>();
    fake.through = (route, answer) =>
      route === "DELETE /connected_accounts/ca_new1"
        ? Effect.tap(answer, () => Deferred.await(held))
        : answer;
    const disconnecting = yield* signIns
      .disconnect({ accountId: "ca_new1", confirmedBots: [] })
      .pipe(Effect.forkChild);
    yield* pass("4 seconds");
    assert.deepStrictEqual(yield* now, [["ca_new1", "waiting"]]);
    yield* Deferred.succeed(held, undefined);
    assert.deepStrictEqual(yield* Fiber.join(disconnecting), { _tag: "disconnected" });
    yield* pass("2 seconds");
    assert.deepStrictEqual(yield* now, []);
    assert.deepStrictEqual(yield* accounts, [[OLD, "expired"]]);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect(
  "still deletes a replaced account when the one in its place is disconnected first",
  () => {
    const fake = expired();
    return Effect.gen(function* () {
      const signIns = yield* AppSignIns.AppSignIns;
      yield* signIns.start({ app: "notion", replaces: OLD });
      status(fake, "ca_new1", "ACTIVE");
      fake.before = (route) => {
        fake.failure = route.endsWith(`/${OLD}`) ? { status: 503, code: 0 } : null;
      };
      yield* pass("2 seconds");
      yield* signIns.disconnect({ accountId: "ca_new1", confirmedBots: [] });
      assert.deepStrictEqual(fake.deleted, ["ca_new1"]);
      fake.before = () => {};
      fake.failure = null;
      yield* pass("62 seconds");
      assert.deepStrictEqual(fake.deleted, ["ca_new1", OLD]);
      assert.deepStrictEqual(yield* accounts, []);
    }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
  },
);

const named = Effect.gen(function* () {
  const read = yield* (yield* ComposioClient.ComposioClient).accounts;
  return read.accounts
    .filter((account) => account.status !== "connecting")
    .map((account) => [account.id, account.label]);
});
/** Connects again an account that has a name. */
const again = Effect.fn(function* (fake: FakeComposio) {
  fake.accounts.find((account) => account.id === OLD)!.alias = "Bureau";
  yield* (yield* AppSignIns.AppSignIns).start({ app: "notion", replaces: OLD });
  status(fake, "ca_new1", "ACTIVE");
});

it.effect("keeps the name of an account connected again, at Composio too", () => {
  const fake = expired();
  return Effect.gen(function* () {
    yield* again(fake);
    // The former account is still there: the name shows already, and Composio cannot take it.
    fake.before = (route) => {
      fake.failure =
        route === `DELETE /connected_accounts/${OLD}` ? { status: 503, code: 0 } : null;
    };
    yield* pass("2 seconds");
    assert.deepStrictEqual(yield* named, [["ca_new1", "Bureau"]]);
    assert.strictEqual(fake.accounts.find(({ id }) => id === "ca_new1")?.alias, undefined);
    fake.before = () => {};
    fake.failure = null;
    yield* pass("62 seconds");
    assert.deepStrictEqual(fake.deleted, [OLD]);
    assert.strictEqual(fake.accounts.find(({ id }) => id === "ca_new1")?.alias, "Bureau");
    assert.deepStrictEqual(yield* named, [["ca_new1", "Bureau"]]);
    assert.deepStrictEqual(yield* (yield* ComposioClient.ComposioClient).pending, []);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});

it.effect("gives the name back after a stop between the deletion and the new name", () => {
  const fake = expired();
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      yield* again(fake);
      fake.before = (route) => {
        fake.failure = route.startsWith("PATCH") ? { status: 503, code: 0 } : null;
      };
      yield* pass("2 seconds");
      assert.deepStrictEqual(fake.deleted, [OLD]);
      assert.deepStrictEqual(yield* named, [["ca_new1", "Bureau"]]);
    }).pipe(Effect.provide(server()));
    fake.before = () => {};
    fake.failure = null;
    yield* Effect.gen(function* () {
      yield* pass("1 second");
      assert.strictEqual(fake.accounts.find(({ id }) => id === "ca_new1")?.alias, "Bureau");
    }).pipe(Effect.provide(server()));
  }).pipe(Effect.provide(lasting(fake)));
});

it.effect("leaves a name another account took, and one the person chose since", () => {
  const fake = expired();
  return Effect.gen(function* () {
    const { pending } = yield* ComposioClient.ComposioClient;
    yield* again(fake);
    fake.before = (route) => {
      if (route !== `DELETE /connected_accounts/${OLD}`) return;
      fake.accounts.push({
        id: "ca_other",
        status: "ACTIVE",
        user_id: "env-a",
        toolkit: { slug: "notion" },
        auth_config: { id: "ac_own", is_disabled: false },
        alias: "Bureau",
      });
    };
    yield* pass("2 seconds");
    assert.strictEqual((yield* pending).length, 1);
    yield* pass("2 hours");
    assert.deepStrictEqual(yield* pending, []);
    assert.deepStrictEqual(yield* named, [
      ["ca_new1", null],
      ["ca_other", "Bureau"],
    ]);

    fake.before = (route) => {
      const chosen = fake.accounts.find(({ id }) => id === "ca_new2");
      if (route === "DELETE /connected_accounts/ca_other" && chosen) chosen.alias = "Maison";
    };
    yield* (yield* AppSignIns.AppSignIns).start({ app: "notion", replaces: "ca_other" });
    status(fake, "ca_new2", "ACTIVE");
    yield* pass("2 seconds");
    assert.deepStrictEqual(yield* named, [
      ["ca_new1", null],
      ["ca_new2", "Maison"],
    ]);
  }).pipe(Effect.provide(server().pipe(Layer.provideMerge(lasting(fake)))));
});
