import { expect, it } from "@effect/vitest";
import { createMemoryHistory, createRouter } from "@tanstack/react-router";
import type { EnvironmentRegistry } from "@yunoo/client-runtime/connection";
import { Persistence } from "@yunoo/client-runtime/platform";
import { EnvironmentQueryStore } from "@yunoo/client-runtime/state/query-persistence";
import { BotId, EnvironmentId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import { AtomRegistry } from "effect/reactivity";
import { vi } from "vite-plus/test";

import { projectFaviconCache } from "../assets/projectFaviconCache";
import { useBrowserHistoryStore } from "../browserHistoryStore";
import { useClosedViewStore } from "../closedViewStore";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useSearchQueryHistoryStore } from "../searchQueryHistoryStore";
import { SIGNED_OUT_STORAGE_KEY } from "../signedOut";
import { startSignOutCleanup } from "./signOutCleanup";

const SERVER = EnvironmentId.make("signed-out-server");
const LAPTOP = EnvironmentId.make("linked-laptop");
const REFS = {
  refs: [],
  isRepo: true,
  hasPrimaryRemote: false,
  nextCursor: null,
  totalCount: 0,
} as const;
/** Each photo is a new one: the cache does not write the same one twice. */
let photos = 0;
const PHOTO = "data:image/png;base64,iVBORw0KGgo=";

/** Runs in the app's own connection runtime, with its IndexedDB. */
const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    EnvironmentRegistry.EnvironmentRegistry | Persistence.EnvironmentCacheStore
  >,
) =>
  Effect.suspend(() => AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime.atom(effect)));

/** Every key this origin holds, in localStorage and in each IndexedDB store. */
const inventory = Effect.promise(async () => {
  const keys = Object.keys(localStorage).map((key) => `local ${key}`);
  const result = <A>(request: IDBRequest<A>) =>
    new Promise<A>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  for (const { name } of await indexedDB.databases()) {
    const database = await result(indexedDB.open(name!));
    for (const store of database.objectStoreNames) {
      const rows = await result(database.transaction(store).objectStore(store).getAllKeys());
      keys.push(...rows.map((key) => `${store} ${String(key)}`));
    }
    database.close();
  }
  return keys;
});
const of = (environmentId: EnvironmentId) =>
  Effect.map(inventory, (keys) => keys.filter((key) => key.includes(environmentId)).toSorted());

/** An answer of the server, kept the way the app keeps it. */
const keep = (environmentId: EnvironmentId) =>
  run(
    Effect.gen(function* () {
      const cache = yield* Persistence.EnvironmentCacheStore;
      yield* cache.saveVcsRefs(environmentId, "/work/secret", REFS);
      yield* (yield* EnvironmentQueryStore)!.save(environmentId, "bots", "kept");
      yield* Effect.promise(async () => {
        const signal = new AbortController().signal;
        const target = { environmentId, botId: BotId.make("ada"), updatedAt: String(++photos) };
        await projectFaviconCache.resolve(target, PHOTO, signal);
        await projectFaviconCache.flush();
      });
    }),
  );
const note = Effect.sync(() => {
  useSearchQueryHistoryStore.getState().remember("secret search");
  useClosedViewStore.getState().remember({
    kind: "panel-tab",
    threadRef: { environmentId: SERVER, threadId: "thread" as never },
    surface: { id: "files", kind: "files" },
  });
  useBrowserHistoryStore.getState().recordVisit("project", "http://localhost/secret", 1);
});
const NOTED = /search-history|closed-views|pullRequests\.(list|detail|recent)/;

const DRAFTS = '{"state":{"prompt":"unsent"},"version":0}';
const SETTINGS = '{"language":"fr"}';

/** The app's own server answers `/api` signed out; no socket ever opens. */
const signedOutServer = Effect.acquireRelease(
  Effect.sync(() => {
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
      return url.pathname.startsWith("/api/")
        ? Promise.reject(new TypeError("no server here"))
        : real(input, init);
    }) satisfies typeof fetch);
  }),
  () => Effect.sync(() => vi.unstubAllGlobals()),
);

/** Reads again until the cleanup is done; each read is a real transaction. */
const eventually = <A>(effect: Effect.Effect<A>, expected: A) =>
  effect.pipe(
    Effect.repeat({
      times: 1_000,
      until: (found) => JSON.stringify(found) === JSON.stringify(expected),
    }),
    Effect.map((found) => expect(found).toEqual(expected)),
  );

const app = Effect.gen(function* () {
  yield* signedOutServer;
  yield* Effect.acquireRelease(
    Effect.sync(() => appAtomRegistry.mount(connectionAtomRuntime)),
    (unmount) => Effect.sync(unmount),
  );
  yield* Effect.acquireRelease(
    Effect.sync(() => startSignOutCleanup()),
    (stop) => Effect.sync(stop),
  );
  localStorage.setItem("yunoo:composer-drafts:v1", DRAFTS);
  localStorage.setItem("yunoo:client-settings:v1", SETTINGS);
  yield* note;
  localStorage.setItem("yunoo.pullRequests.recentDetails", "[]");
  localStorage.setItem(`yunoo.pullRequests.detail:${SERVER}:p:o/r#1`, "{}");
  localStorage.setItem("yunoo.pullRequests.listScopes", "[]");
  yield* keep(SERVER);
  yield* keep(LAPTOP);
  expect((yield* of(SERVER)).length).toBeGreaterThan(4);
  const laptop = yield* of(LAPTOP);
  expect(laptop.length).toBeGreaterThan(2);

  const check = Effect.gen(function* () {
    // Only the marker names the server.
    yield* eventually(of(SERVER), []);
    expect(localStorage.getItem(SIGNED_OUT_STORAGE_KEY)).toBe(SERVER);
    expect((yield* inventory).filter((key) => NOTED.test(key))).toEqual([]);
    yield* eventually(
      Effect.promise(
        () =>
          new Promise<string>((resolve) => {
            const open = indexedDB.open("yunoo:browser-history:v1");
            open.onsuccess = () => {
              const rows = open.result.transaction("history").objectStore("history").getAll();
              rows.onsuccess = () => {
                open.result.close();
                resolve(JSON.stringify(rows.result));
              };
            };
          }),
      ),
      '[{"byProjectKey":{},"projectKeyByThreadKey":{}}]',
    );
    expect(yield* of(LAPTOP)).toEqual(laptop);
    expect(localStorage.getItem("yunoo:composer-drafts:v1")).toBe(DRAFTS);
    expect(localStorage.getItem("yunoo:client-settings:v1")).toBe(SETTINGS);
  });
  /** The server's last answers, and what the person does next in a tab still open. */
  const lateWrites = Effect.gen(function* () {
    yield* keep(SERVER);
    yield* note;
  });
  return { check, lateWrites };
});

it.live("another tab signs out: this one clears too, and keeps nothing it still receives", () =>
  Effect.gen(function* () {
    const { check, lateWrites } = yield* app;
    // A real second document of the origin, so the browser itself sends the event here.
    const tab = document.body.appendChild(document.createElement("iframe"));
    tab.contentWindow!.localStorage.setItem(SIGNED_OUT_STORAGE_KEY, SERVER);
    yield* check;
    yield* lateWrites;
    yield* check;
    // Paired again: the open tab keeps what it learns from then on.
    tab.contentWindow!.localStorage.removeItem(SIGNED_OUT_STORAGE_KEY);
    tab.remove();
    yield* keep(SERVER);
    expect((yield* of(SERVER)).length).toBeGreaterThan(2);
  }).pipe(Effect.scoped),
);

it.live("opening the app signed out clears the account, not the settings or the drafts", () =>
  Effect.gen(function* () {
    const { check, lateWrites } = yield* app;
    // The real root route: its gate says that this device must pair again.
    const { Route } = yield* Effect.promise(() => import("../routes/__root"));
    const history = createMemoryHistory({ initialEntries: ["/"] });
    yield* Effect.promise(() => createRouter({ routeTree: Route, history }).load());
    yield* check;
    yield* lateWrites;
    yield* check;
  }).pipe(Effect.scoped),
);
