import { assert, it } from "@effect/vitest";
import { type AppConnectionError, type AppDisconnectResult, BotId } from "@yunoo/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import { HttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as Bots from "../bots/Bots.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AppSignIns from "./AppSignIns.ts";
import * as AtelierApps from "./AtelierApps.ts";
import * as BotAppAccess from "./BotAppAccess.ts";
import * as ComposioClient from "./ComposioClient.ts";
import { client, FakeComposio, services } from "./FakeComposio.testkit.ts";

const KEPT = BotId.make("kept");
const TAKEN = BotId.make("taken");
const OLD = "ca_fake000003";
const LENGTH = 5;

const bot = (id: BotId) => ({ id, createdAt: "2026-12-01T00:00:00.000Z" });
const server = (fake: FakeComposio) =>
  Layer.mergeAll(AppSignIns.layer, AtelierApps.layer).pipe(
    Layer.provideMerge(Layer.mergeAll(client(), BotAppAccess.layer)),
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(HttpClient.HttpClient, fake.client),
        // Nothing is read again here: files would only make each step wait.
        FileSystem.layerNoop({
          writeFileString: () => Effect.void,
          rename: () => Effect.void,
        }),
        ServerSettings.layerTest({ appsEnabled: true }),
        Layer.mock(Bots.Bots)({
          list: Effect.succeed({ bots: [bot(KEPT), bot(TAKEN)], broken: [] } as never),
          get: (id) => Effect.succeed(bot(id) as never),
          events: Stream.empty,
        }),
      ),
    ),
  );

/** Lets what can go on without the clock go on: answers are read in a few turns. */
const settle = Effect.repeat(Effect.yieldNow, { times: 6 });
const pass = (duration: Duration.Input) => Effect.andThen(TestClock.adjust(duration), settle);

/** Plays the actions, then lets everything end. Answers with what could be done after them. */
const play = Effect.fn(function* (actions: ReadonlyArray<string>) {
  const fake = new FakeComposio();
  fake.opensAccounts = true;
  fake.accounts = [
    {
      id: OLD,
      status: "EXPIRED",
      user_id: "env-a",
      toolkit: { slug: "notion" },
      auth_config: { id: "ac_own", is_disabled: false },
    },
  ];
  // An account someone disconnects goes when answers are back; one canceled says nothing until then.
  const silent = new Set<string>();
  let held: { readonly id: string; readonly over: Deferred.Deferred<void> } | undefined;
  fake.before = (route) => {
    const isSilent = [...silent].some((id) => route.endsWith(`/${id}`));
    fake.failure = isSilent ? { status: 503, code: 0 } : null;
  };
  fake.through = (route, answer) =>
    held !== undefined && route === `DELETE /connected_accounts/${held.id}`
      ? Effect.andThen(Deferred.await(held.over), answer)
      : answer;

  return yield* Effect.gen(function* () {
    const signIns = yield* AppSignIns.AppSignIns;
    const apps = yield* AtelierApps.AtelierApps;
    const access = yield* BotAppAccess.BotAppAccess;
    const composio = yield* ComposioClient.ComposioClient;
    for (const { accountId } of yield* access.all) yield* access.forgetAccount(accountId);
    yield* access.set(KEPT, OLD, "write");
    yield* access.set(TAKEN, OLD, "write");

    const named = new Set<string>();
    let taken = false;
    let leaving: Fiber.Fiber<AppDisconnectResult, AppConnectionError> | undefined;
    let leavingBots: ReadonlyArray<BotId> = [];
    const created = (status: string) =>
      fake.accounts.filter((account) => account.id !== OLD && account.status === status);

    /** As the page does: asks, reads who loses the account, then confirms. */
    const disconnect = Effect.fn(function* (accountId: string) {
      held = { id: accountId, over: yield* Deferred.make<void>() };
      leavingBots = [];
      const ask = (confirmedBots: ReadonlyArray<BotId>) =>
        signIns.disconnect({ accountId, confirmedBots });
      leaving = yield* ask([]).pipe(
        Effect.flatMap((first) => {
          if (first._tag === "disconnected") return Effect.succeed(first);
          leavingBots = first.bots.map(({ id }) => id);
          return ask(leavingBots);
        }),
        Effect.forkChild,
      );
      yield* settle;
      yield* pass("2 seconds");
    });
    const answer = Effect.gen(function* () {
      silent.clear();
      if (held !== undefined) yield* Deferred.succeed(held.over, undefined);
      held = undefined;
      if (leaving !== undefined) {
        const exit = yield* Fiber.await(leaving);
        if (Exit.isSuccess(exit) && exit.value._tag === "disconnected") {
          for (const id of leavingBots) named.add(id);
        }
        leaving = undefined;
      }
      yield* pass("2 seconds");
      // One given up on is only asked about each minute.
      const isWaiting = (yield* composio.pending).some((entry) => entry.canceled === true);
      if (isWaiting) yield* pass("62 seconds");
    });
    const finish = (account: { status: string }) =>
      Effect.sync(() => {
        account.status = "ACTIVE";
      });

    /** What can be done now, by its name. */
    const possible = Effect.gen(function* () {
      const actions = new Map<string, Effect.Effect<void>>();
      const pending = (yield* composio.pending).filter((entry) => entry.done !== true);
      const waiting = pending.find((entry) => entry.canceled !== true);
      const line = yield* composio.successors(OLD);
      const isThere = fake.accounts.some((account) => account.id === OLD);
      if (waiting !== undefined) {
        const { accountId } = waiting;
        actions.set(
          "cancel, no answer",
          Effect.sync(() => silent.add(accountId)).pipe(Effect.andThen(signIns.cancel(accountId))),
        );
      } else if (isThere && line.length === 1) {
        actions.set(
          "connect again",
          Effect.ignore(signIns.start({ app: "notion", replaces: OLD })),
        );
      }
      const open = created("INITIATED");
      if (open.length > 0) actions.set("finish the last", finish(open.at(-1)!));
      if (open.length > 1) actions.set("finish the first", finish(open[0]!));
      if (leaving !== undefined || pending.length > 0) actions.set("answers are back", answer);
      if (!taken) {
        actions.set(
          "take a bot away",
          Effect.gen(function* () {
            // From a page that was not read again.
            yield* apps.setAccess({ botId: TAKEN, accountId: OLD, access: "none" });
            taken = true;
          }).pipe(Effect.orDie),
        );
      }
      if (leaving === undefined) {
        const active = created("ACTIVE");
        if (isThere) actions.set("disconnect the former", disconnect(OLD));
        if (active.length > 0) actions.set("disconnect the last", disconnect(active.at(-1)!.id));
        if (active.length > 1) actions.set("disconnect the first", disconnect(active[0]!.id));
      }
      return actions;
    });

    for (const action of actions) {
      yield* (yield* possible).get(action)!;
      yield* settle;
    }
    const next = [...(yield* possible).keys()];

    yield* answer;
    for (const account of created("INITIATED")) yield* finish(account);
    yield* answer;

    const said = actions.join(" > ");
    const usable = Effect.fn(function* (id: BotId) {
      const held = yield* access.of(id);
      return fake.accounts.some((account) => held.has(account.id));
    });
    const all = [KEPT, ...(taken ? [] : [TAKEN])];
    for (const id of all) {
      if (!named.has(id)) assert.isTrue(yield* usable(id), `${id} lost its access: ${said}`);
    }
    assert.deepStrictEqual(yield* composio.pending, [], `not over: ${said}`);
    // The page that was never read again takes the other bot away too.
    yield* apps.setAccess({ botId: KEPT, accountId: OLD, access: "none" });
    if (!taken) yield* apps.setAccess({ botId: TAKEN, accountId: OLD, access: "none" });
    assert.deepStrictEqual(yield* access.all, [], `still has access: ${said}`);
    return next;
  }).pipe(Effect.provide(server(fake)), Effect.orDie);
});

it.effect("keeps every bot's access right, whatever is done and in whatever order", () =>
  Effect.gen(function* () {
    const wrong: Array<string> = [];
    let played = 0;
    let sequences: ReadonlyArray<ReadonlyArray<string>> = [[]];
    for (let length = 0; length <= LENGTH; length++) {
      const longer: Array<ReadonlyArray<string>> = [];
      for (const actions of sequences) {
        played += 1;
        const exit = yield* Effect.exit(play(actions));
        if (Exit.isFailure(exit)) wrong.push(String(exit.cause));
        else longer.push(...exit.value.map((action) => [...actions, action]));
      }
      sequences = longer;
    }
    assert.deepStrictEqual(wrong.slice(0, 10), [], `${wrong.length} of ${played}`);
    assert.isAbove(played, 100);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(SqlitePersistence.layerMemory, SecureRandom.layerWebCrypto).pipe(
        Layer.provideMerge(services(new FakeComposio())),
      ),
    ),
  ),
);
