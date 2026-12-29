import { expect, it } from "@effect/vitest";
import {
  type Bot,
  type BotEvent,
  BotGroupId,
  BotId,
  type BotLayout,
  EnvironmentAuthorizationError,
  EnvironmentId,
  IsoDateTime,
  WS_METHODS,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { vi } from "vite-plus/test";

import * as ConnectionDriver from "../connection/driver.ts";
import { isEnvironmentAccessEnded, setEnvironmentAccessEnded } from "../connection/endedAccess.ts";
import {
  AVAILABLE_CONNECTION_STATE,
  BearerConnectionTarget,
  ConnectionBlockedError,
  ConnectionTransientError,
  type PreparedConnection,
  PrimaryConnectionTarget,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type { RpcSession } from "../rpc/session.ts";
import { createBotEnvironmentAtoms } from "./bots.ts";
import { EnvironmentQueryStore } from "./queryPersistence.ts";
import { environmentConnectionAtom } from "./runtime.ts";
import { createShownBotsAtomFamily } from "./shownBots.ts";

const ONE = EnvironmentId.make("one");
const TWO = EnvironmentId.make("two");
const at = Schema.decodeSync(IsoDateTime)("2026-12-10T09:00:00.000Z");
const bot = (id: string, name = id): Bot => ({
  id: BotId.make(id),
  name,
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: at,
  updatedAt: at,
});
const snapshot = (...bots: ReadonlyArray<Bot>): BotEvent => ({
  type: "snapshot",
  list: { bots, broken: [] },
});
const order = (...ids: ReadonlyArray<string>): BotLayout => ({
  ungrouped: [],
  groups: [{ id: BotGroupId.make("g"), name: "Makers", botIds: ids.map((id) => BotId.make(id)) }],
});
const denied = new EnvironmentAuthorizationError({
  message: "no",
  requiredScope: "orchestration:read",
});

/** One launch of the app against a server that says only what the test sends; `rows` is the device. */
const launch = Effect.fn("ShownBotsTest.launch")(function* (rows: Map<string, string>) {
  const lists = yield* Queue.unbounded<BotEvent, EnvironmentAuthorizationError>();
  const layouts = yield* Queue.unbounded<BotLayout>();
  const session = {
    client: {
      [WS_METHODS.botsSubscribe]: () => Stream.fromQueue(lists),
      [WS_METHODS.botsLayoutSubscribe]: () => Stream.fromQueue(layouts),
    },
  } as unknown as RpcSession;
  const state = yield* SubscriptionRef.make<SupervisorConnectionState>({
    ...AVAILABLE_CONNECTION_STATE,
    desired: true,
    phase: "connecting",
  });
  const sessions = yield* SubscriptionRef.make(Option.none<RpcSession>());
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: new PrimaryConnectionTarget({
      environmentId: ONE,
      label: "One",
      httpBaseUrl: "http://one.test",
      wsBaseUrl: "ws://one.test",
    }),
    state,
    session: sessions,
    prepared: yield* SubscriptionRef.make(Option.none<PreparedConnection>()),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  });
  const environments = {
    // Only the first environment is there; the second stays silent.
    followStream: <A, E, R>(environmentId: EnvironmentId, stream: Stream.Stream<A, E, R>) =>
      environmentId === ONE
        ? Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor)
        : Stream.never,
  } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"];
  const runtime = Atom.runtime(
    Layer.mergeAll(
      Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, environments),
      Layer.succeed(EnvironmentQueryStore, {
        load: (environmentId, key) =>
          Effect.sync(() => Option.fromUndefinedOr(rows.get(`${environmentId}:${key}`))),
        save: (environmentId, key, payload) =>
          Effect.sync(() => void rows.set(`${environmentId}:${key}`, payload)),
      }),
    ),
  );
  const signedOut = Atom.make(false);
  const shownBots = createShownBotsAtomFamily(
    runtime,
    createBotEnvironmentAtoms(runtime, { keepOnDevice: true }),
    (environmentId) => (environmentId === ONE ? signedOut : Atom.make(false)),
  );
  const registry = yield* Effect.acquireRelease(Effect.sync(AtomRegistry.make), (made) =>
    Effect.sync(() => made.dispose()),
  );
  registry.mount(shownBots(ONE));
  registry.mount(shownBots(TWO));
  const connection = environmentConnectionAtom(runtime, ONE);
  registry.mount(connection);
  const read = (environmentId = ONE) => {
    const shown = registry.get(shownBots(environmentId));
    return { ...shown, bots: shown.bots?.map((entry) => entry.name) ?? null };
  };
  const setPhase = (next: Partial<SupervisorConnectionState>) =>
    SubscriptionRef.update(state, (current) => ({ ...current, ...next }));
  return {
    read,
    phase: () => AsyncResult.getOrElse(registry.get(connection), () => null)?.[0].phase,
    lists,
    layouts,
    setPhase,
    signOut: Effect.sync(() => registry.set(signedOut, true)),
    connect: SubscriptionRef.set(sessions, Option.some(session)).pipe(
      Effect.andThen(setPhase({ phase: "connected" })),
    ),
    until: (check: () => void) => Effect.promise(() => vi.waitFor(check)),
  };
});

/** A first launch that saw two bots in the owner's order, and left them on the device. */
const kept = Effect.fn("ShownBotsTest.kept")(function* () {
  const rows = new Map<string, string>();
  const first = yield* launch(rows);
  yield* first.connect;
  yield* Queue.offer(first.lists, snapshot(bot("ada"), bot("bob")));
  yield* Queue.offer(first.layouts, order("bob", "ada"));
  yield* first.until(() => expect(rows.size).toBe(2));
  return rows;
});

it.live("holds a first list back until its order is there, so no bot moves", () =>
  Effect.gen(function* () {
    const app = yield* launch(new Map());
    yield* app.connect;
    yield* Queue.offer(app.lists, snapshot(bot("ada"), bot("bob")));
    yield* app.until(() => expect(Queue.sizeUnsafe(app.lists)).toBe(0));
    expect(app.read()).toEqual({
      bots: null,
      layout: null,
      kept: false,
      live: false,
      failed: false,
    });
    yield* Queue.offer(app.layouts, order("bob", "ada"));
    yield* app.until(() =>
      expect(app.read()).toEqual({
        bots: ["ada", "bob"],
        layout: order("bob", "ada"),
        kept: false,
        live: true,
        failed: false,
      }),
    );
  }).pipe(Effect.scoped),
);

it.live("shows the kept bots before the server, then what the server says", () =>
  Effect.gen(function* () {
    const app = yield* launch(yield* kept());
    yield* app.until(() => expect(app.read().bots).toEqual(["ada", "bob"]));
    expect(app.read()).toMatchObject({ layout: order("bob", "ada"), kept: true, live: false });
    // The other environment gets none of them.
    expect(app.read(TWO).bots).toBeNull();
    yield* app.connect;
    // Bob was deleted and Ada renamed on another device meanwhile.
    yield* Queue.offer(app.lists, snapshot(bot("ada", "Ada L.")));
    yield* app.until(() => expect(app.read()).toMatchObject({ bots: ["Ada L."], kept: false }));
  }).pipe(Effect.scoped),
);

it.live("keeps what a list shows of a bot, and none of its settings", () =>
  Effect.gen(function* () {
    const rows = yield* kept();
    const list = [...rows].find(([key]) => key.includes("bots:list"))![1];
    const { id, name, role, picture, projects, updatedAt } = bot("ada");
    expect((JSON.parse(list) as ReadonlyArray<object>)[0]).toEqual({
      id,
      name,
      role,
      picture,
      projects,
      updatedAt,
    });
  }).pipe(Effect.scoped),
);

it.live("says there is no bot only once the server did", () =>
  Effect.gen(function* () {
    const rows = new Map<string, string>();
    const first = yield* launch(rows);
    yield* first.connect;
    yield* Queue.offer(first.lists, snapshot());
    yield* first.until(() => expect(first.read().bots).toEqual([]));
    yield* first.until(() => expect(rows.size).toBe(1));
    const second = yield* launch(rows);
    yield* Effect.yieldNow;
    expect(second.read().bots).toBeNull();
  }).pipe(Effect.scoped),
);

/** One address refuses a credential it does not know; the other, whose access is good, is silent. */
const refusedByOneOfTwoAddresses = (reason: "authentication" | "permission") => {
  const address = (connectionId: string) =>
    new BearerConnectionTarget({ environmentId: ONE, label: "One", connectionId });
  const refusing = address("bearer:lan");
  return ConnectionDriver.connectOverRoutes(
    {
      target: address("bearer:tailnet"),
      profile: Option.none(),
      enabled: true,
      alternateRoutes: [{ target: refusing, profile: Option.none() }],
    },
    (route) => Effect.succeed(route.target === refusing ? "answered" : "silent"),
    (route) =>
      Effect.fail(
        route.target === refusing
          ? new ConnectionBlockedError({ reason, hop: "server", detail: "Unknown credential." })
          : new ConnectionTransientError({ reason: "transport", detail: "Timed out." }),
      ),
  ).pipe(Effect.scoped, Effect.flip);
};

it.live.each(["authentication", "permission"] as const)(
  "still shows and keeps the bots of a machine that is only blocked (%s)",
  (reason) =>
    Effect.gen(function* () {
      const rows = yield* kept();
      const saved = new Map(rows);
      const app = yield* launch(rows);
      yield* app.until(() => expect(app.read().bots).toEqual(["ada", "bob"]));
      const lastFailure = yield* refusedByOneOfTwoAddresses(reason);
      expect(lastFailure).toMatchObject({ _tag: "ConnectionBlockedError", reason });
      yield* app.setPhase({ phase: "blocked", lastFailure });
      yield* app.until(() => expect(app.phase()).toBe("blocked"));
      expect(isEnvironmentAccessEnded(ONE)).toBe(false);
      expect(app.read()).toMatchObject({ bots: ["ada", "bob"], kept: true, live: false });
      // The next launch has them too.
      const next = yield* launch(rows);
      yield* next.until(() => expect(next.read().bots).toEqual(["ada", "bob"]));
      expect(rows).toEqual(saved);
    }).pipe(Effect.scoped),
);

it.live("hides and erases the kept bots when the app is signed out", () =>
  Effect.gen(function* () {
    const rows = yield* kept();
    const app = yield* launch(rows);
    yield* app.signOut;
    expect(app.read()).toMatchObject({ bots: null, failed: true });
    yield* app.until(() => expect([...rows.values()]).toEqual(["null", "null"]));
  }).pipe(Effect.scoped),
);

it.live("hides the kept bots, and erases none, when this device may no longer read them", () =>
  Effect.gen(function* () {
    const rows = yield* kept();
    const saved = new Map(rows);
    const app = yield* launch(rows);
    yield* app.until(() => expect(app.read().bots).not.toBeNull());
    yield* app.connect;
    yield* Queue.fail(app.lists, denied);
    yield* app.until(() => expect(app.read()).toMatchObject({ bots: null, failed: true }));
    const next = yield* launch(rows);
    yield* next.until(() => expect(next.read().bots).toEqual(["ada", "bob"]));
    expect(rows).toEqual(saved);
  }).pipe(Effect.scoped),
);

it.live("hides the bots of an ended access, whatever error is shown, and keeps none again", () =>
  Effect.gen(function* () {
    const rows = yield* kept();
    const app = yield* launch(rows);
    yield* app.connect;
    yield* Queue.offer(app.lists, snapshot(bot("ada")));
    yield* app.until(() => expect(app.read()).toMatchObject({ bots: ["ada"], kept: false }));

    yield* Effect.acquireRelease(
      Effect.sync(() => setEnvironmentAccessEnded(ONE, true)),
      () => Effect.sync(() => setEnvironmentAccessEnded(ONE, false)),
    );
    rows.clear();
    yield* app.setPhase({
      phase: "blocked",
      lastFailure: new ConnectionBlockedError({ reason: "unsupported", detail: "too old" }),
    });
    yield* app.until(() => expect(app.read()).toMatchObject({ bots: null, failed: true }));
    // A list still on its way when the access ended.
    yield* Queue.offer(app.lists, snapshot(bot("ada"), bot("bob")));
    yield* app.until(() => expect(Queue.sizeUnsafe(app.lists)).toBe(0));
    yield* Effect.yieldNow;
    expect(app.read().bots).toBeNull();
    expect(rows.size).toBe(0);

    // Paired again: what was kept before stays gone until the server sends its list.
    setEnvironmentAccessEnded(ONE, false);
    yield* app.setPhase({ phase: "connected", lastFailure: null });
    yield* Queue.offer(app.lists, snapshot(bot("eve")));
    yield* Queue.offer(app.layouts, order("eve"));
    yield* app.until(() => expect(app.read().bots).toEqual(["eve"]));
  }).pipe(Effect.scoped),
);

it.live("keeps the last bots of a machine that went away", () =>
  Effect.gen(function* () {
    const app = yield* launch(yield* kept());
    yield* app.connect;
    yield* Queue.offer(app.lists, snapshot(bot("ada")));
    yield* app.until(() => expect(app.read().kept).toBe(false));
    yield* app.setPhase({ phase: "offline" });
    yield* app.until(() => expect(app.read()).toMatchObject({ bots: ["ada"], live: false }));
  }).pipe(Effect.scoped),
);
