import { RegistryContext } from "@effect/atom-react";
import { expect, it } from "@effect/vitest";
import { createMemoryHistory, createRouter } from "@tanstack/react-router";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
  EnvironmentRegistry,
  EnvironmentSupervisor,
} from "@yunoo/client-runtime/connection";
import { EnvironmentQueryStore } from "@yunoo/client-runtime/state/query-persistence";
import { queryPersistenceKey } from "@yunoo/client-runtime/state/runtime";
import { keepBotLayout, keepBotList } from "@yunoo/client-runtime/state/shown-bots";
import { type Bot, BotId, EnvironmentId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { AtomRegistry } from "effect/reactivity";
import { vi } from "vite-plus/test";

import { render } from "../../test/render";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useSidebarBots } from "./bots";

const SERVER = EnvironmentId.make("kept-server");
const LAPTOP = EnvironmentId.make("kept-laptop");
const KEYS = ["environment-data:bots:list", "environment-data:bots:layout"].map((label) =>
  queryPersistenceKey(label, {}),
);

/** Runs in the app's own connection runtime: its registry, its IndexedDB. A new atom runs each time. */
const run = <A, E>(effect: Effect.Effect<A, E, EnvironmentRegistry.EnvironmentRegistry>) =>
  Effect.suspend(() => AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime.atom(effect)));

const bot = (id: string): Bot => ({
  id: BotId.make(id),
  name: id,
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-10T09:00:00.000Z" as Bot["createdAt"],
  updatedAt: "2026-12-10T09:00:00.000Z" as Bot["updatedAt"],
});

const rows = (environmentId: EnvironmentId) =>
  run(
    Effect.gen(function* () {
      const store = (yield* EnvironmentQueryStore)!;
      return yield* Effect.forEach(KEYS, (key) =>
        store.load(environmentId, key).pipe(Effect.map(Option.getOrNull)),
      );
    }),
  );

/** Reads the database again until the rows are as expected; each read is a real transaction. */
const rowsBecome = (environmentId: EnvironmentId, expected: (row: string | null) => boolean) =>
  rows(environmentId).pipe(
    Effect.repeat({ times: 1_000, until: (found) => found.every(expected) }),
    Effect.map((found) => expect(found.every(expected)).toBe(true)),
  );

/** What an earlier launch left in the browser's database, written the way the app writes it. */
const keep = Effect.fn("KeptBotsTest.keep")(function* (environmentId: EnvironmentId, id: string) {
  const list = Stream.concat(Stream.make([bot(id)]), Stream.never);
  const layout = Stream.make({ ungrouped: [BotId.make(id)], groups: [] });
  const supervisor = { target: { environmentId } } as never;
  yield* run(
    Effect.gen(function* () {
      yield* Effect.forkScoped(Stream.runDrain(keepBotList(list)));
      yield* Effect.forkScoped(Stream.runDrain(keepBotLayout(Stream.concat(layout, Stream.never))));
      yield* rowsBecome(environmentId, (row) => row !== null);
    }).pipe(
      Effect.scoped,
      Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    ),
  );
});

/** Sorted: which machine is found first is not the subject. */
function Listed() {
  const names = useSidebarBots().entries.map((entry) => entry.bot.name);
  return <p>{names.toSorted().join(" ")}</p>;
}
const sidebar = Effect.acquireDisposable(
  Effect.promise(() =>
    render(
      <RegistryContext value={appAtomRegistry}>
        <Listed />
      </RegistryContext>,
    ),
  ),
);

/** The app's own server answers `/api` signed out; no socket ever opens. */
const signedOutServer = Effect.sync(() => {
  const real = globalThis.fetch;
  const json = (body: object) => Promise.resolve(Response.json(body));
  vi.stubGlobal("fetch", ((input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.pathname.startsWith("/.well-known/yunoo")) {
      return json({
        environmentId: SERVER,
        label: "Server",
        platform: { os: "linux", arch: "x64" },
        serverVersion: "0.0.0-test",
        capabilities: { repositoryIdentity: true },
      });
    }
    if (url.pathname.startsWith("/api/auth/session")) {
      return json({
        authenticated: false,
        auth: {
          policy: "loopback-browser",
          bootstrapMethods: ["one-time-token"],
          sessionMethods: ["browser-session-cookie"],
          sessionCookieName: "yunoo_session",
        },
      });
    }
    if (url.pathname.startsWith("/api/") || url.hostname.endsWith(".invalid")) {
      return Promise.reject(new TypeError("no server here"));
    }
    return real(input, init);
  }) satisfies typeof fetch);
}).pipe((stub) => Effect.acquireRelease(stub, () => Effect.sync(() => vi.unstubAllGlobals())));

const LINKED = new BearerConnectionRegistration({
  target: new BearerConnectionTarget({
    environmentId: LAPTOP,
    connectionId: "laptop",
    label: "Laptop",
  }),
  profile: new BearerConnectionProfile({
    connectionId: "laptop",
    environmentId: LAPTOP,
    label: "Laptop",
    httpBaseUrl: "https://laptop.invalid",
    wsBaseUrl: "wss://laptop.invalid",
  }),
  credential: new BearerConnectionCredential({ token: "test" }),
});

it.live(
  "clears a removed machine's bots from the browser's database, then the server's at sign-out",
  () =>
    Effect.gen(function* () {
      yield* signedOutServer;
      // The app keeps its one runtime open; without a reader here, each `run` would start another.
      yield* Effect.acquireRelease(
        Effect.sync(() => appAtomRegistry.mount(connectionAtomRuntime)),
        (unmount) => Effect.sync(unmount),
      );
      yield* keep(SERVER, "ada");
      yield* keep(LAPTOP, "bob");
      const registry = yield* run(EnvironmentRegistry.EnvironmentRegistry);
      yield* registry.register(LINKED);
      const screen = yield* sidebar;
      const lists = (names: string) =>
        Effect.promise(() => vi.waitFor(() => expect(screen.container.textContent).toBe(names)));
      yield* lists("ada bob");

      yield* registry.remove(LAPTOP);
      expect(yield* rows(LAPTOP)).toEqual([null, null]);
      yield* lists("ada");
      expect(yield* rows(SERVER)).not.toContain(null);

      // The real root route: its gate says that this device must pair again.
      const { Route } = yield* Effect.promise(() => import("../routes/__root"));
      const history = createMemoryHistory({ initialEntries: ["/"] });
      yield* Effect.promise(() => createRouter({ routeTree: Route, history }).load());
      yield* lists("");
      yield* rowsBecome(SERVER, (row) => row === "null");
    }).pipe(Effect.scoped),
);
