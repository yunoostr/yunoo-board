import { assert, it } from "@effect/vitest";
import { type AppTroubles as Troubles, BotId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSettings from "../serverSettings.ts";
import * as AppTroubles from "./AppTroubles.ts";
import * as BotAppAccess from "./BotAppAccess.ts";
import * as ComposioClient from "./ComposioClient.ts";

const account = (
  id: string,
  app: string,
  status: ComposioClient.ComposioAccountStatus = "connected",
  lostAt?: number,
): ComposioClient.ComposioAccount => ({
  id,
  app,
  status,
  label: "someone@example.com",
  createdAt: "2026-12-01T00:00:00.000Z",
  ...(lostAt === undefined ? {} : { lostAt }),
});
const app = (slug: string, name: string, connection: "managed" | "own-app" = "managed") =>
  ({ slug, name, connection }) as ComposioClient.ComposioApp;
const QUIET: ComposioClient.ComposioTroubles = { lost: [], pause: null };

/** The service over a Composio client that says what a test makes it say. */
const setup = Effect.gen(function* () {
  const troubles = yield* SubscriptionRef.make(QUIET);
  const version = yield* SubscriptionRef.make(0);
  const state = {
    accounts: [] as ReadonlyArray<ComposioClient.ComposioAccount>,
    rights: [] as ReadonlyArray<BotAppAccess.AppRight>,
    reads: 0,
    dismissed: [] as Array<number>,
  };
  const layer = AppTroubles.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.mock(ComposioClient.ComposioClient)({
          connected: () => true,
          troubles: SubscriptionRef.changes(troubles),
          accounts: Effect.sync(() => {
            state.reads += 1;
            return { accounts: state.accounts, stale: false };
          }),
          lastKnown: Effect.sync(() => ({
            apps: [app("gmail", "Gmail"), app("slack", "Slack"), app("twitter", "X", "own-app")],
            accounts: state.accounts,
            keySavedAt: null,
          })),
          dismissPause: (at) => Effect.sync(() => void state.dismissed.push(at)),
        }),
        Layer.mock(BotAppAccess.BotAppAccess)({
          all: Effect.sync(() => state.rights),
          changes: SubscriptionRef.changes(version),
        }),
        ServerSettings.layerTest({ appsEnabled: true }),
      ),
    ),
  );
  const right = (botId: string, accountId: string): BotAppAccess.AppRight => ({
    botId: BotId.make(botId),
    accountId,
    access: "read",
    waiting: false,
  });
  return { state, troubles, version, layer, right };
});

it.effect("tells of a lost account once for all its bots, and never whose it is", () =>
  Effect.gen(function* () {
    const { state, troubles, version, layer, right } = yield* setup;
    yield* Effect.gen(function* () {
      const service = yield* AppTroubles.AppTroubles;
      const told: Array<Troubles> = [];
      const following = yield* service.all.pipe(
        Stream.runForEach((next) => Effect.sync(() => void told.push(next))),
        Effect.forkChild({ startImmediately: true }),
      );
      const settle = Effect.repeat(Effect.yieldNow, { times: 50 });
      yield* settle;
      assert.deepStrictEqual(told, [{ lost: [], pause: null }]);

      state.accounts = [
        account("ca_1", "twitter", "expired", 0),
        account("ca_2", "gmail", "revoked", 60_000),
        account("ca_3", "gmail"),
        account("ca_4", "slack", "connecting"),
      ];
      state.rights = Array.from({ length: 10 }, (_, index) => right(`bot-${index}`, "ca_1"));
      const lost = [
        { id: "ca_1", seenAt: 0 },
        { id: "ca_2", seenAt: 60_000 },
      ];
      yield* SubscriptionRef.set(troubles, { lost, pause: null });
      yield* settle;
      assert.strictEqual(told.length, 2);
      assert.deepStrictEqual(told[1], {
        lost: [
          {
            id: "ca_1",
            app: "twitter",
            name: "X",
            status: "expired",
            seenAt: "1970-01-01T00:00:00.000Z",
            bots: state.rights.map((each) => each.botId),
            ownApp: true,
          },
          {
            id: "ca_2",
            app: "gmail",
            name: "Gmail",
            status: "stopped",
            seenAt: "1970-01-01T00:01:00.000Z",
            bots: [],
            several: true,
          },
        ],
        pause: null,
      });
      assert.notInclude(JSON.stringify(told), "someone@example.com");
      // Read again with nothing new: nothing is told twice.
      yield* SubscriptionRef.set(troubles, { lost: [...lost], pause: null });
      yield* settle;
      assert.strictEqual(told.length, 2);
      // A bot loses its right: the line names one less.
      state.rights = state.rights.slice(1);
      yield* SubscriptionRef.set(version, 1);
      yield* settle;
      assert.strictEqual(told.at(-1)?.lost[0]?.bots.length, 9);
      yield* SubscriptionRef.set(troubles, QUIET);
      yield* settle;
      assert.deepStrictEqual(told.at(-1), { lost: [], pause: null });
      yield* Fiber.interrupt(following);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("names the connected apps a used-up plan stops, and nothing while apps are off", () =>
  Effect.gen(function* () {
    const { state, troubles, layer } = yield* setup;
    state.accounts = [
      account("ca_1", "gmail"),
      account("ca_2", "gmail"),
      account("ca_3", "slack"),
      account("ca_4", "twitter", "expired"),
    ];
    yield* SubscriptionRef.set(troubles, { lost: [], pause: { at: 0, seen: false } });
    yield* Effect.gen(function* () {
      const service = yield* AppTroubles.AppTroubles;
      const settings = yield* ServerSettings.ServerSettingsService;
      const [now] = yield* service.all.pipe(Stream.take(1), Stream.runCollect);
      assert.deepStrictEqual(now?.pause, {
        at: "1970-01-01T00:00:00.000Z",
        seen: false,
        apps: [
          { slug: "gmail", name: "Gmail" },
          { slug: "slack", name: "Slack" },
        ],
      });
      yield* service.dismissPause("1970-01-01T00:01:00.000Z");
      assert.deepStrictEqual(state.dismissed, [60_000]);
      yield* settings.updateSettings({ appsEnabled: false });
      const [off] = yield* service.all.pipe(Stream.take(1), Stream.runCollect);
      assert.deepStrictEqual(off, { lost: [], pause: null });
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("looks for ended sign-ins every hour, only when there is an account to look at", () =>
  Effect.gen(function* () {
    const { state, layer } = yield* setup;
    yield* Effect.gen(function* () {
      yield* TestClock.adjust("2 hours");
      assert.strictEqual(state.reads, 0);
      state.accounts = [account("ca_1", "gmail")];
      yield* TestClock.adjust("1 hour");
      assert.strictEqual(state.reads, 1);
      yield* TestClock.adjust("1 hour");
      assert.strictEqual(state.reads, 2);
    }).pipe(Effect.provide(layer));
  }),
);
