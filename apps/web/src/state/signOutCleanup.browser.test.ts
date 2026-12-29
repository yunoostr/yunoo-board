import { expect, it } from "@effect/vitest";
import { createMemoryHistory, createRouter } from "@tanstack/react-router";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
  EnvironmentRegistry,
} from "@yunoo/client-runtime/connection";
import { Persistence } from "@yunoo/client-runtime/platform";
import { persistQuery } from "@yunoo/client-runtime/state/query-persistence";
import { BotId, EnvironmentId, ORCHESTRATION_PROTOCOL_VERSION } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AtomRegistry } from "effect/reactivity";
import { vi } from "vite-plus/test";

import { projectFaviconCache } from "../assets/projectFaviconCache";
import { useBrowserHistoryStore } from "../browserHistoryStore";
import { useClosedViewStore } from "../closedViewStore";
import { showDesignPage } from "../components/design/designCameras";
import { connectionAtomRuntime } from "../connection/runtime";
import { __resetServerAuthBootstrapForTests } from "../environments/primary/auth";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useSearchQueryHistoryStore } from "../searchQueryHistoryStore";
import { SIGNED_OUT_STORAGE_KEY } from "../signedOut";
import { primaryEnvironmentIdAtom, primarySignedOutAtom } from "./primaryEnvironment";
import { startSignOutCleanup } from "./signOutCleanup";
import { startSignOutDetection } from "./signOutDetection";

const SERVER = EnvironmentId.make("signed-out-server");
const LAPTOP = EnvironmentId.make("linked-laptop");
const LAPTOP_HOST = "laptop.example.test";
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
const inDatabase = (key: string) => !key.startsWith("local ");
const of = (environmentId: EnvironmentId) =>
  Effect.map(inventory, (keys) => keys.filter((key) => key.includes(environmentId)).toSorted());

const keptQuery = persistQuery(Schema.String);

/** An answer of the server, kept the way the app keeps it. */
const keep = (environmentId: EnvironmentId) =>
  run(
    Effect.gen(function* () {
      const cache = yield* Persistence.EnvironmentCacheStore;
      yield* cache.saveVcsRefs(environmentId, "/work/secret", REFS);
      yield* keptQuery.save(environmentId, "bots", "kept");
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
  showDesignPage(`${SERVER}:project:project`, "page");
});
const NOTED = /search-history|closed-views|design-view|pullRequests\.(list|detail|recent)/;

const DRAFTS = '{"state":{"prompt":"unsent"},"version":0}';
const SETTINGS = '{"language":"fr"}';

/** What the server thinks of this browser: each socket is refused, and this says why. */
let signedIn = false;
let refusals: string[] = [];

/** Holds back the answer that names the server. */
let nameServer: Promise<void> | undefined;

/** The app's own server answers `/api`, signed out unless told otherwise; no socket ever opens. */
const signedOutServer = Effect.acquireRelease(
  Effect.sync(() => {
    const real = globalThis.fetch;
    const RealSocket = globalThis.WebSocket;
    vi.stubGlobal(
      "WebSocket",
      class extends RealSocket {
        constructor() {
          // Nothing listens there: the browser reports it as it reports a refused upgrade.
          super("ws://127.0.0.1:1/");
        }
      },
    );
    const json = async (body: object) => Response.json(body);
    vi.stubGlobal("fetch", ((input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.pathname.startsWith("/.well-known/yunoo")) {
        return Promise.resolve(nameServer)
          .then(() => ({
            environmentId: url.hostname === LAPTOP_HOST ? LAPTOP : SERVER,
            label: "Server",
            platform: { os: "linux", arch: "x64" },
            serverVersion: "0.0.0-test",
            orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
            capabilities: { repositoryIdentity: true },
          }))
          .then(json);
      }
      if (url.pathname.startsWith("/api/auth/session")) {
        return json({
          authenticated: signedIn,
          auth: {
            policy: "loopback-browser",
            bootstrapMethods: ["one-time-token"],
            sessionMethods: ["browser-session-cookie"],
            sessionCookieName: "yunoo_session",
          },
        });
      }
      if (url.pathname.startsWith("/api/auth/websocket-ticket")) {
        refusals.push(url.pathname);
        return Promise.resolve(
          Response.json(
            {
              _tag: "EnvironmentAuthInvalidError",
              code: "auth_invalid",
              reason: "invalid_credential",
              credentialFailureReason: "session_revoked",
              traceId: "trace",
            },
            { status: 401 },
          ),
        );
      }
      return url.pathname.startsWith("/api/")
        ? Promise.reject(new TypeError("no server here"))
        : real(input, init);
    }) satisfies typeof fetch);
  }),
  () =>
    Effect.sync(() => {
      vi.unstubAllGlobals();
      nameServer = undefined;
      signedIn = false;
      refusals = [];
      __resetServerAuthBootstrapForTests();
      localStorage.clear();
      appAtomRegistry.set(primarySignedOutAtom, false);
    }),
);

/** A real second document of the origin, so the browser itself sends its storage events here. */
const otherTab = Effect.acquireRelease(
  Effect.sync(() => document.body.appendChild(document.createElement("iframe"))),
  (frame) => Effect.sync(() => frame.remove()),
).pipe(Effect.map((frame) => frame.contentWindow!.localStorage));

/** Resolves once this tab has handled every storage event sent before. */
const handled = (tab: Storage) =>
  Effect.promise(
    () =>
      new Promise<void>((resolve) => {
        const listener = (event: StorageEvent) => {
          if (event.key !== "test:last" || event.newValue === null) return;
          window.removeEventListener("storage", listener);
          resolve();
        };
        window.addEventListener("storage", listener);
        tab.setItem("test:last", "sent");
      }),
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

/** The app asks its server who it is as it starts, then every three seconds. */
const serverNamed = Effect.promise(
  () =>
    new Promise<void>((resolve) => {
      const unsubscribe = appAtomRegistry.subscribe(
        primaryEnvironmentIdAtom,
        (id) => {
          if (id !== SERVER) return;
          resolve();
          queueMicrotask(() => unsubscribe());
        },
        { immediate: true },
      );
    }),
);

const readHistory = Effect.promise(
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
);

/** The page would leave the test. */
const reload = vi.fn();

/** The app open on its real root route, signed in when it loaded. */
const openTab = Effect.gen(function* () {
  signedIn = true;
  const { Route } = yield* Effect.promise(() => import("../routes/__root"));
  const history = createMemoryHistory({ initialEntries: ["/"] });
  const router = createRouter({ routeTree: Route, history });
  yield* Effect.promise(() => router.load());
  expect(appAtomRegistry.get(primarySignedOutAtom)).toBe(false);
  return router;
});
const watch = (router: Parameters<typeof startSignOutDetection>[0]) =>
  Effect.acquireRelease(
    Effect.sync(() => startSignOutDetection(router)),
    (stop) => Effect.sync(stop),
  );

const app = Effect.gen(function* () {
  reload.mockClear();
  yield* signedOutServer;
  yield* Effect.acquireRelease(
    Effect.sync(() => appAtomRegistry.mount(connectionAtomRuntime)),
    (unmount) => Effect.sync(unmount),
  );
  yield* Effect.acquireRelease(
    Effect.sync(() => startSignOutCleanup(appAtomRegistry, reload)),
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
    yield* eventually(readHistory, '[{"byProjectKey":{},"projectKeyByThreadKey":{}}]');
    expect(yield* of(LAPTOP)).toEqual(laptop);
    expect(localStorage.getItem("yunoo:composer-drafts:v1")).toBe(DRAFTS);
    expect(localStorage.getItem("yunoo:client-settings:v1")).toBe(SETTINGS);
  });
  /** The server's last answers, and what the person does next in a tab still open. */
  const lateWrites = Effect.gen(function* () {
    yield* keep(SERVER);
    yield* note;
  });
  /** What the browser keeps, once whatever cleanup had started is over. */
  const settled = Effect.gen(function* () {
    // Same runtime and same databases as a cleanup, which would come first.
    yield* run(Effect.flatMap(Persistence.EnvironmentCacheStore, (cache) => cache.clear(LAPTOP)));
    return yield* Effect.repeat(readHistory, { times: 20 });
  });
  const kept = yield* of(SERVER);
  const checkKept = Effect.gen(function* () {
    expect(yield* settled).toContain("secret");
    // A tab that knows it is signed out drops its localStorage at once; the databases can wait.
    expect((yield* of(SERVER)).filter(inDatabase)).toEqual(kept.filter(inDatabase));
    expect(localStorage.getItem(SIGNED_OUT_STORAGE_KEY)).toBe(null);
  });
  return { check, checkKept, lateWrites, settled };
});

// First: the app keeps the server's id from one test to the next.
it.live("a pairing made before the server's id is known cancels the cleanup", () =>
  Effect.gen(function* () {
    const { promise, resolve } = Promise.withResolvers<void>();
    nameServer = promise;
    const { checkKept } = yield* app;
    const tab = yield* otherTab;
    expect(appAtomRegistry.get(primaryEnvironmentIdAtom)).toBe(null);
    appAtomRegistry.set(primarySignedOutAtom, true);
    expect(localStorage.getItem(SIGNED_OUT_STORAGE_KEY)).not.toBe(null);
    tab.removeItem(SIGNED_OUT_STORAGE_KEY);
    resolve();
    yield* serverNamed;
    yield* checkKept;
  }).pipe(Effect.scoped),
);

it.live("another tab signs out: this one clears too, and keeps nothing it still receives", () =>
  Effect.gen(function* () {
    const { check, lateWrites } = yield* app;
    const tab = yield* otherTab;
    tab.setItem(SIGNED_OUT_STORAGE_KEY, SERVER);
    yield* check;
    yield* lateWrites;
    yield* check;
    // Paired again: the open tab keeps what it learns from then on.
    tab.removeItem(SIGNED_OUT_STORAGE_KEY);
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
    yield* serverNamed;
    yield* check;
    yield* lateWrites;
    yield* check;
  }).pipe(Effect.scoped),
);

it.live("a tab that hears of the sign-out after the new pairing erases nothing", () =>
  Effect.gen(function* () {
    const { checkKept } = yield* app;
    const tab = yield* otherTab;
    tab.setItem(SIGNED_OUT_STORAGE_KEY, SERVER);
    tab.removeItem(SIGNED_OUT_STORAGE_KEY);
    yield* handled(tab);
    expect((yield* inventory).filter((key) => NOTED.test(key))).not.toEqual([]);
    yield* checkKept;
  }).pipe(Effect.scoped),
);

it.live("a cleanup under way when the browser is paired again goes no further", () =>
  Effect.gen(function* () {
    const { settled } = yield* app;
    const tab = yield* otherTab;
    // Runs right after the cleanup's own listener, before anything asynchronous.
    window.addEventListener("storage", () => localStorage.removeItem(SIGNED_OUT_STORAGE_KEY), {
      once: true,
    });
    tab.setItem(SIGNED_OUT_STORAGE_KEY, SERVER);
    yield* handled(tab);
    // The visits are emptied only once their database is open, which is after the pairing.
    expect(yield* settled).toContain("secret");
    expect(localStorage.getItem(SIGNED_OUT_STORAGE_KEY)).toBe(null);
  }).pipe(Effect.scoped),
);

it.live("a tab left open learns that its access was revoked, and clears the account", () =>
  Effect.gen(function* () {
    const { check, lateWrites } = yield* app;
    const router = yield* openTab;
    signedIn = false;
    yield* watch(router);
    yield* serverNamed;
    yield* check;
    yield* lateWrites;
    yield* check;
    // Another tab pairs again: this one starts over instead of staying on the pairing page.
    const tab = yield* otherTab;
    expect(reload).not.toHaveBeenCalled();
    tab.removeItem(SIGNED_OUT_STORAGE_KEY);
    yield* handled(tab);
    expect(reload).toHaveBeenCalledOnce();
  }).pipe(Effect.scoped),
);

it.live("a refusal read after a new pairing signs nobody out, and is not asked in a loop", () =>
  Effect.gen(function* () {
    const { checkKept } = yield* app;
    const router = yield* openTab;
    const invalidate = vi.spyOn(router, "invalidate");
    yield* watch(router);
    yield* serverNamed;
    yield* eventually(
      Effect.map(inventory, () => refusals.length > 0),
      true,
    );
    yield* checkKept;
    // The refusal, and at most the one retry.
    expect(refusals.length).toBeLessThanOrEqual(2);
    expect(invalidate).not.toHaveBeenCalled();
  }).pipe(Effect.scoped),
);

it.live("a linked machine that revokes this browser is forgotten, and stays listed", () =>
  Effect.gen(function* () {
    yield* app;
    const own = yield* of(SERVER);
    const base = { environmentId: LAPTOP, label: "Laptop", connectionId: `bearer:${LAPTOP_HOST}` };
    yield* run(
      Effect.flatMap(EnvironmentRegistry.EnvironmentRegistry, (registry) =>
        registry.register(
          new BearerConnectionRegistration({
            target: new BearerConnectionTarget(base),
            profile: new BearerConnectionProfile({
              ...base,
              httpBaseUrl: `https://${LAPTOP_HOST}`,
              wsBaseUrl: `wss://${LAPTOP_HOST}`,
            }),
            credential: new BearerConnectionCredential({ token: "old-token" }),
          }),
        ),
      ),
    );
    yield* eventually(of(LAPTOP), []);
    // Its last answers, which the app's own cache, queries and images all refuse.
    yield* keep(LAPTOP);
    expect(yield* of(LAPTOP)).toEqual([]);
    expect(yield* of(SERVER)).toEqual(own);
    expect(localStorage.getItem("yunoo:composer-drafts:v1")).toBe(DRAFTS);
    const listed = yield* run(
      Effect.flatMap(EnvironmentRegistry.EnvironmentRegistry, (registry) =>
        SubscriptionRef.get(registry.entries),
      ),
    );
    expect(listed.has(LAPTOP)).toBe(true);
    yield* run(
      Effect.flatMap(EnvironmentRegistry.EnvironmentRegistry, (registry) =>
        registry.remove(LAPTOP),
      ),
    );
  }).pipe(Effect.scoped),
);
