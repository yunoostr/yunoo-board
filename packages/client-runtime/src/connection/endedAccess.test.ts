import {
  EnvironmentId,
  ORCHESTRATION_PROTOCOL_VERSION,
  type OrchestrationV2ShellSnapshot,
  type ServerConfig,
} from "@yunoo/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Atom, AtomRegistry } from "effect/reactivity";
import * as TestClock from "effect/testing/TestClock";

import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import * as Persistence from "../platform/persistence.ts";
import {
  type ConnectionCatalogDocument,
  EMPTY_CONNECTION_CATALOG_DOCUMENT,
  registerConnectionInCatalog,
  removeConnectionFromCatalog,
  setRoutesInCatalog,
} from "../platform/storageDocument.ts";
import * as RpcHttp from "../rpc/http.ts";
import * as RpcSession from "../rpc/session.ts";
import { v2ShellSnapshot } from "../state/orchestrationV2TestFixtures.ts";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  type ConnectionRegistration,
  SshConnectionProfile,
  SshConnectionRegistration,
} from "./catalog.ts";
import * as Connectivity from "./connectivity.ts";
import * as ConnectionCredentialStore from "./credentialStore.ts";
import * as ConnectionDriver from "./driver.ts";
import {
  emptyWhileAccessEnded,
  isEnvironmentAccessEnded,
  setEnvironmentAccessEnded,
  withoutEndedAccess,
} from "./endedAccess.ts";
import { endedSessionError } from "./errors.ts";
import {
  BearerConnectionTarget,
  ConnectionBlockedError,
  ConnectionTransientError,
  SshConnectionTarget,
  type SupervisorConnectionState,
} from "./model.ts";
import * as ConnectionProfileStore from "./profileStore.ts";
import * as EnvironmentRegistry from "./registry.ts";
import * as ConnectionResolver from "./resolver.ts";
import * as ConnectionWakeups from "./wakeups.ts";
import { createEnvironmentShellAtoms, EMPTY_SHELL_STATE } from "../state/shell.ts";
import * as ShellSnapshotLoader from "../state/shellSnapshotHttp.ts";
import { isEnvironmentShellPending } from "../state/workspace.ts";

const LAPTOP = EnvironmentId.make("ended-laptop");
const DESK = EnvironmentId.make("ended-desk");
const SNAPSHOT: OrchestrationV2ShellSnapshot = { ...v2ShellSnapshot, snapshotSequence: 1 };

const pairing = (token: string, host = "laptop.example.test", environmentId = LAPTOP) => {
  const connectionId = `bearer:${host}`;
  const base = { environmentId, label: "Laptop", connectionId };
  return new BearerConnectionRegistration({
    target: new BearerConnectionTarget(base),
    profile: new BearerConnectionProfile({
      ...base,
      httpBaseUrl: `https://${host}`,
      wsBaseUrl: `wss://${host}`,
    }),
    credential: new BearerConnectionCredential({ token }),
  });
};
const sshBase = { environmentId: LAPTOP, label: "Laptop", connectionId: "ssh:laptop" };
const SSH_TARGET = { alias: "laptop", hostname: "laptop", username: "me", port: 22 };
const SSH_PAIRING = new SshConnectionRegistration({
  target: new SshConnectionTarget(sshBase),
  profile: new SshConnectionProfile({ ...sshBase, target: SSH_TARGET }),
  credential: new BearerConnectionCredential({ token: "old-token" }),
});
const SSH_PAIRING_NEW = new SshConnectionRegistration({
  ...SSH_PAIRING,
  credential: new BearerConnectionCredential({ token: "new-token" }),
});

const refusal = (body: object, status = 401) =>
  Response.json(
    { _tag: "EnvironmentAuthInvalidError", code: "auth_invalid", traceId: "trace", ...body },
    { status },
  );
const ended = (credentialFailureReason: string) =>
  refusal({ reason: "invalid_credential", credentialFailureReason });
const TICKET = { ticket: "ticket", expiresAt: "2026-06-06T01:00:00.000Z" };

/** What stays on the device from one launch of the app to the next. */
interface Disk {
  document: ConnectionCatalogDocument;
  readonly shells: Map<EnvironmentId, OrchestrationV2ShellSnapshot>;
}
const makeDisk = (...registrations: ReadonlyArray<ConnectionRegistration>): Disk => {
  setEnvironmentAccessEnded(LAPTOP, false);
  return {
    document: registrations.reduce<ConnectionCatalogDocument>(
      (document, registration) =>
        registerConnectionInCatalog(document, registration, [
          ...document.targets.filter(
            (target) => target.environmentId === registration.target.environmentId,
          ),
          registration.target,
        ]),
      EMPTY_CONNECTION_CATALOG_DOCUMENT,
    ),
    shells: new Map([
      [LAPTOP, SNAPSHOT],
      [DESK, SNAPSHOT],
    ]),
  };
};
const tokens = (disk: Disk) => disk.document.credentials.map(({ credential }) => credential.token);

interface Server {
  /** The answer to a ticket request, which is where a session is checked. */
  readonly ticket: (token: string, host: string) => Response | Promise<Response>;
  readonly descriptor?: (host: string) => Response | Promise<Response> | undefined;
}
const accepting = (...accepted: ReadonlyArray<string>): Server => ({
  ticket: (token) => (accepted.includes(token) ? Response.json(TICKET) : ended("session_revoked")),
});

/** One launch: the real registry, driver, resolver and authorization over a scripted server. */
const launch = (
  disk: Disk,
  server: Server,
  options: {
    readonly directHeaders?: boolean;
    readonly offline?: boolean;
    /** Whether the socket opened under this number, from 1, delivers nothing more. */
    readonly socketSilent?: (opened: number) => boolean;
    readonly beforeSave?: Effect.Effect<void>;
    readonly beforeClear?: Effect.Effect<void>;
    readonly prepareSsh?: ClientCapabilities.SshEnvironmentGateway["Service"]["prepare"];
  } = {},
) => {
  const requests: Array<string> = [];
  const drafts: Array<EnvironmentId> = [];
  let sockets = 0;
  const tokenOf = (init: RequestInit | undefined) =>
    new Headers(init?.headers).get("authorization")?.replace("Bearer ", "") ?? "";
  // Like the web's: each tab keeps a copy, and reads the stored document again to write it.
  let copy: ConnectionCatalogDocument | undefined;
  const catalog = {
    read: Effect.sync(() => (copy ??= disk.document)),
    readStored: Effect.sync(() => (copy = disk.document)),
    update: (transform: (document: ConnectionCatalogDocument) => ConnectionCatalogDocument) =>
      Effect.sync(() => void (copy = disk.document = transform(disk.document))),
  };
  const cache = withoutEndedAccess({
    loadShell: (id) => Effect.sync(() => Option.fromUndefinedOr(disk.shells.get(id))),
    saveShell: (id, snapshot) =>
      (options.beforeSave ?? Effect.void).pipe(
        Effect.andThen(Effect.sync(() => void disk.shells.set(id, snapshot))),
      ),
    loadThread: () => Effect.succeedNone,
    saveThread: () => Effect.void,
    removeThread: () => Effect.void,
    loadServerConfig: () => Effect.succeedNone,
    saveServerConfig: () => Effect.void,
    loadVcsRefs: () => Effect.succeedNone,
    saveVcsRefs: () => Effect.void,
    removeVcsRefs: () => Effect.void,
    clearVcsRefs: () => Effect.void,
    clear: (id) =>
      (options.beforeClear ?? Effect.void).pipe(
        Effect.andThen(Effect.sync(() => void disk.shells.delete(id))),
      ),
  });
  const layerHost = Layer.mergeAll(
    RpcHttp.layerRemoteHttpClient(((input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      requests.push(url.pathname);
      return Promise.resolve(
        url.pathname.startsWith("/.well-known/")
          ? (server.descriptor?.(url.hostname) ??
              Response.json({
                environmentId: LAPTOP,
                label: "Laptop",
                platform: { os: "linux", arch: "x64" },
                serverVersion: "0.0.0-test",
                orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
                capabilities: { repositoryIdentity: true },
              }))
          : server.ticket(tokenOf(init), url.hostname),
      );
    }) satisfies typeof fetch),
    Layer.succeed(Persistence.ConnectionTargetStore, {
      list: Effect.sync(() => disk.document.targets),
      listDisabled: Effect.succeed([]),
      listPinned: Effect.succeed([]),
    }),
    Layer.succeed(Persistence.ConnectionRegistrationStore, {
      register: (registration, routes) =>
        catalog.update((document) => registerConnectionInCatalog(document, registration, routes)),
      setRoutes: (id, routes) =>
        catalog.update((document) => setRoutesInCatalog(document, id, routes)),
      remove: (id) => catalog.update((document) => removeConnectionFromCatalog(document, id)),
      setEnabled: () => Effect.void,
      setPinned: () => Effect.void,
    }),
    Layer.succeed(ConnectionProfileStore.ConnectionProfileStore, {
      get: (id) =>
        Effect.sync(() =>
          Option.fromUndefinedOr(
            disk.document.profiles.find((profile) => profile.connectionId === id),
          ),
        ),
      put: () => Effect.void,
      remove: () => Effect.void,
    }),
    Layer.succeed(
      ConnectionCredentialStore.ConnectionCredentialStore,
      ConnectionCredentialStore.makeFromCatalog(catalog),
    ),
    Layer.succeed(Persistence.EnvironmentCacheStore, cache),
    Layer.succeed(Persistence.EnvironmentOwnedDataCleanup, {
      clear: (id) => Effect.sync(() => void drafts.push(id)),
    }),
    Layer.succeed(ClientCapabilities.PrimaryEnvironmentAuth, { bearerToken: Effect.succeedNone }),
    Layer.succeed(ClientCapabilities.ClientPresentation, {
      metadata: { label: "Test", deviceType: "mobile", surface: "mobile" },
    }),
    Layer.succeed(ClientCapabilities.SshEnvironmentGateway, {
      provision: () => Effect.die("unused"),
      prepare: options.prepareSsh ?? (() => Effect.die("unused")),
      disconnect: () => Effect.void,
    }),
    Layer.succeed(Connectivity.Connectivity, {
      status: Effect.sync(() => (options.offline === true ? "offline" : "online")),
      changes: Stream.never,
    }),
    Layer.succeed(ConnectionWakeups.ConnectionWakeups, { changes: Stream.never }),
    Layer.succeed(RpcSession.RpcSessionFactory, {
      connect: (prepared) => {
        const opened = ++sockets;
        const silent = () => options.socketSilent?.(opened) ?? false;
        return Effect.succeed({
          client: {} as RpcSession.RpcSession["client"],
          // One that has its configuration is watched for silence.
          initialConfig:
            options.socketSilent === undefined
              ? Effect.never
              : Effect.succeed({
                  environment: { capabilities: { connectionProbe: true } },
                } as ServerConfig),
          subscribeServerConfig: () => Stream.never,
          // A refused upgrade says nothing more than a socket that did not open.
          ready: Effect.suspend(() => {
            const token = prepared.httpAuthorization?.token ?? "";
            return prepared.socketHeaders === undefined || token === "new-token"
              ? Effect.void
              : Effect.fail(
                  new ConnectionTransientError({ reason: "transport", detail: "Closed." }),
                );
          }),
          probe: Effect.suspend(() => (silent() ? Effect.never : Effect.void)),
          inboundFrames: Effect.succeed(0),
          awaitingReply: Effect.sync(silent),
          closed: Effect.never,
        });
      },
    }),
  );
  const layer = EnvironmentRegistry.layer.pipe(
    Layer.provide(ConnectionDriver.layer),
    Layer.provide(ConnectionResolver.layer),
    Layer.provide(
      RemoteEnvironmentAuthorization.layerWithOptions(
        options.directHeaders === true ? { directWebSocketHeaders: true } : {},
      ),
    ),
    Layer.provide(layerHost),
  );
  const run = <A, E>(
    use: (
      registry: EnvironmentRegistry.EnvironmentRegistry["Service"],
    ) => Effect.Effect<A, E, EnvironmentRegistry.EnvironmentRegistry>,
  ) =>
    Effect.gen(function* () {
      const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
      yield* registry.start;
      return yield* use(registry);
      // Its own services, even when another tab is already open.
    }).pipe(Effect.provide(layer, { local: true }), Effect.scoped);
  return { run, requests, drafts, cache };
};

const until = (
  registry: EnvironmentRegistry.EnvironmentRegistry["Service"],
  phase: SupervisorConnectionState["phase"],
) =>
  registry.stateChanges(LAPTOP).pipe(
    Stream.filter((state) => state.phase === phase),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );
/** Lets the fibers that follow the connection state do all their work. */
const settle = Effect.forEach(Array.from({ length: 20 }), () => TestClock.adjust(0), {
  discard: true,
});

describe("access ended by the server", () => {
  it.effect.each([
    { reason: "session_revoked", directHeaders: false },
    { reason: "session_revoked", directHeaders: true },
    { reason: "session_expired", directHeaders: false },
    { reason: "session_expired", directHeaders: true },
  ] as const)("forgets the machine's data and token: %o", ({ reason, directHeaders }) =>
    Effect.gen(function* () {
      const disk = makeDisk(pairing("old-token"));
      const before = disk.document;
      const first = launch(disk, { ticket: () => ended(reason) }, { directHeaders });
      yield* first.run((registry) =>
        Effect.gen(function* () {
          expect((yield* until(registry, "blocked")).lastFailure).toMatchObject({
            failureCause: reason,
          });
          yield* settle;
          expect([...disk.shells.keys()]).toEqual([DESK]);
          expect(tokens(disk)).toEqual([""]);
          // An answer that was still on its way.
          yield* first.cache.saveShell(LAPTOP, SNAPSHOT);
          expect([...disk.shells.keys()]).toEqual([DESK]);
        }),
      );
      // The machine stays listed; drafts and unsent work are not touched.
      expect(disk.document.targets).toEqual(before.targets);
      expect(disk.document.profiles).toEqual(before.profiles);
      expect(first.drafts).toEqual([]);

      // The next launch still says why, without asking the server.
      setEnvironmentAccessEnded(LAPTOP, false);
      const second = launch(disk, accepting());
      yield* second.run((registry) =>
        Effect.gen(function* () {
          expect(isEnvironmentAccessEnded(LAPTOP)).toBe(true);
          expect((yield* until(registry, "blocked")).lastFailure).toMatchObject({
            failureCause: reason,
          });
        }),
      );
      expect(second.requests).toEqual([]);
    }),
  );

  const HTML = { status: 401, headers: { "content-type": "text/html" } };
  const otherAnswers: ReadonlyArray<readonly [string, Server]> = [
    ["a proxy's 401 page", { ticket: () => new Response("<h1>Sign in</h1>", HTML) }],
    ["another service's 401", { ticket: () => Response.json({ error: "no" }, { status: 401 }) }],
    [
      "a 401 that only looks alike",
      {
        ticket: () =>
          Response.json({ credentialFailureReason: "session_revoked" }, { status: 401 }),
      },
    ],
    ["a 500", { ticket: () => new Response("", { status: 500 }) }],
    [
      "a 503 with the refusal's body",
      {
        ticket: () =>
          refusal(
            { reason: "invalid_credential", credentialFailureReason: "session_revoked" },
            503,
          ),
      },
    ],
    ["an outage", { ticket: () => Promise.reject(new TypeError("Failed to fetch")) }],
    ["no answer in time", { ticket: () => new Promise(() => {}) }],
    ["a missing credential", { ticket: () => refusal({ reason: "missing_credential" }) }],
    ["an unknown credential", { ticket: () => refusal({ reason: "invalid_credential" }) }],
    [
      "a missing permission",
      {
        ticket: () =>
          Response.json(
            {
              _tag: "EnvironmentScopeRequiredError",
              code: "insufficient_scope",
              requiredScope: "orchestration:read",
              traceId: "trace",
            },
            { status: 403 },
          ),
      },
    ],
    [
      "another machine at the address",
      {
        ticket: () => ended("session_revoked"),
        descriptor: () =>
          Response.json({
            environmentId: "someone-else",
            label: "Other",
            platform: { os: "linux", arch: "x64" },
            serverVersion: "0.0.0-test",
            capabilities: { repositoryIdentity: true },
          }),
      },
    ],
  ];
  it.effect.each(
    otherAnswers.flatMap(([name, server]) =>
      [false, true].map((directHeaders) => ({ name, server, directHeaders })),
    ),
  )("keeps everything after $name (direct headers: $directHeaders)", ({ server, directHeaders }) =>
    Effect.gen(function* () {
      const disk = makeDisk(pairing("old-token"));
      const before = disk.document;
      yield* launch(disk, server, { directHeaders }).run((registry) =>
        Effect.gen(function* () {
          const failed = yield* registry.stateChanges(LAPTOP).pipe(
            Stream.filter((state) => state.lastFailure !== null),
            Stream.runHead,
            Effect.forkChild,
          );
          yield* settle;
          yield* TestClock.adjust("15 seconds");
          yield* Fiber.join(failed);
          yield* settle;
          expect(isEnvironmentAccessEnded(LAPTOP)).toBe(false);
        }),
      );
      expect([...disk.shells.keys()]).toEqual([LAPTOP, DESK]);
      expect(disk.document).toEqual(before);
    }),
  );

  it.effect("drops a save that was under way when the access ended", () =>
    Effect.gen(function* () {
      const disk = makeDisk(pairing("old-token"));
      const encoding = yield* Deferred.make<void>();
      const app = launch(disk, accepting(), { beforeSave: Deferred.await(encoding) });
      const save = yield* Effect.forkChild(app.cache.saveShell(LAPTOP, SNAPSHOT));
      yield* Effect.yieldNow;
      yield* app.run((registry) => until(registry, "blocked").pipe(Effect.andThen(settle)));
      yield* Deferred.succeed(encoding, undefined);
      yield* Fiber.join(save);
      expect([...disk.shells.keys()]).toEqual([DESK]);
    }),
  );

  it.effect("finishes on the next launch, offline, a cleanup that was cut short", () =>
    Effect.gen(function* () {
      const disk = makeDisk(pairing("old-token"));
      let blockedDuringClear = false;
      const clearing = yield* Deferred.make<void>();
      yield* launch(disk, accepting(), {
        beforeClear: Effect.sync(() => {
          blockedDuringClear = isEnvironmentAccessEnded(LAPTOP);
        }).pipe(
          Effect.andThen(Deferred.succeed(clearing, undefined)),
          Effect.andThen(Effect.never),
        ),
      }).run(() => Deferred.await(clearing));
      // Writes stop first, and the token goes last.
      expect(blockedDuringClear).toBe(true);
      expect(tokens(disk)).toEqual(["old-token"]);
      expect(disk.shells.has(LAPTOP)).toBe(true);

      setEnvironmentAccessEnded(LAPTOP, false);
      const next = launch(disk, accepting(), { offline: true });
      yield* next.run(() => settle);
      expect([...disk.shells.keys()]).toEqual([DESK]);
      expect(tokens(disk)).toEqual([""]);
      expect(next.requests).toEqual([]);
    }),
  );

  it.effect("keeps the machine's data again once it is paired again", () =>
    Effect.gen(function* () {
      const disk = makeDisk(pairing("old-token"));
      const app = launch(disk, accepting("new-token"));
      yield* app.run((registry) =>
        Effect.gen(function* () {
          yield* until(registry, "blocked");
          yield* settle;
          yield* registry.register(pairing("new-token"));
          yield* app.cache.saveShell(LAPTOP, SNAPSHOT);
          yield* until(registry, "connected");
          yield* settle;
        }),
      );
      expect(disk.shells.has(LAPTOP)).toBe(true);
      expect(tokens(disk)).toEqual(["new-token"]);
    }),
  );

  it.effect.each([false, true])(
    "a refusal that arrives after a new pairing erases nothing (direct headers: %s)",
    (directHeaders) =>
      Effect.gen(function* () {
        const disk = makeDisk(pairing("old-token"));
        const answer = Promise.withResolvers<Response>();
        const asked = yield* Deferred.make<void>();
        const app = launch(
          disk,
          {
            ticket: (token) => {
              if (token === "new-token") return Response.json(TICKET);
              Deferred.doneUnsafe(asked, Effect.void);
              return answer.promise;
            },
          },
          { directHeaders },
        );
        yield* app.run((registry) =>
          Effect.gen(function* () {
            yield* Deferred.await(asked);
            // Another tab of the same browser pairs, which this one does not hear about.
            disk.document = registerConnectionInCatalog(disk.document, pairing("new-token"));
            answer.resolve(ended("session_revoked"));
            yield* until(registry, "backoff");
            yield* settle;
            expect(isEnvironmentAccessEnded(LAPTOP)).toBe(false);
            const connected = yield* Effect.forkChild(until(registry, "connected"));
            yield* TestClock.adjust("30 seconds");
            yield* Fiber.join(connected);
          }),
        );
        expect([...disk.shells.keys()]).toEqual([LAPTOP, DESK]);
        expect(tokens(disk)).toEqual(["new-token"]);
      }),
  );

  it.effect("a tab that knew of the refusal uses the pairing another tab made since", () =>
    Effect.gen(function* () {
      const disk = makeDisk(pairing("old-token"));
      const app = launch(disk, accepting("new-token"));
      yield* app.run((registry) =>
        Effect.gen(function* () {
          yield* until(registry, "blocked");
          yield* settle;
          expect(disk.shells.has(LAPTOP)).toBe(false);
          disk.document = registerConnectionInCatalog(disk.document, pairing("new-token"));
          disk.shells.set(LAPTOP, SNAPSHOT);
          yield* registry.retryNow(LAPTOP);
          yield* settle;
          expect((yield* registry.state(LAPTOP)).phase).toBe("connected");
        }),
      );
      expect(disk.shells.has(LAPTOP)).toBe(true);
      expect(tokens(disk)).toEqual(["new-token"]);
    }),
  );

  it.effect("waits for every pairing of the machine to be refused", () =>
    Effect.gen(function* () {
      const disk = makeDisk(pairing("tailnet-token"), pairing("lan-token", "lan.example.test"));
      const away = (host: string) =>
        host === "lan.example.test" ? Promise.reject(new TypeError("away from home")) : undefined;
      const ticket = () => ended("session_revoked");
      yield* launch(disk, {
        ticket,
        descriptor: (host) =>
          away(host) ??
          Response.json({
            environmentId: LAPTOP,
            label: "Laptop",
            platform: { os: "linux", arch: "x64" },
            serverVersion: "0.0.0-test",
            capabilities: { repositoryIdentity: true },
          }),
      }).run((registry) =>
        Effect.gen(function* () {
          const retrying = yield* Effect.forkChild(until(registry, "backoff"));
          yield* settle;
          yield* TestClock.adjust("10 seconds");
          yield* Fiber.join(retrying);
          yield* settle;
        }),
      );
      expect(disk.shells.has(LAPTOP)).toBe(true);
      expect(tokens(disk).toSorted()).toEqual(["lan-token", "tailnet-token"]);

      // Home again, where the second pairing is refused too.
      yield* launch(disk, { ticket }).run((registry) =>
        until(registry, "blocked").pipe(Effect.andThen(settle)),
      );
      expect(disk.shells.has(LAPTOP)).toBe(false);
      expect(tokens(disk)).toEqual(["", ""]);
    }),
  );

  it.effect.each(["ended first", "ended last"])(
    "a machine that was off comes back over its good access (%s)",
    (order) =>
      Effect.gen(function* () {
        const pairings = [pairing("lan-token", "lan.example.test"), pairing("new-token")];
        const disk = makeDisk(...(order === "ended first" ? pairings : pairings.toReversed()));
        disk.document = {
          ...disk.document,
          credentials: disk.document.credentials.map((saved) =>
            saved.credential.token === "lan-token"
              ? {
                  ...saved,
                  credential: new BearerConnectionCredential({
                    token: "lan-token",
                    ended: "session_expired",
                  }),
                }
              : saved,
          ),
        };
        let on = false;
        const app = launch(disk, {
          ...accepting("new-token"),
          descriptor: () => (on ? undefined : Promise.reject(new TypeError("off"))),
        });
        yield* app.run((registry) =>
          Effect.gen(function* () {
            yield* settle;
            yield* TestClock.adjust("10 minutes");
            expect((yield* registry.state(LAPTOP)).phase).not.toBe("connected");
            on = true;
            yield* TestClock.adjust("1 hour");
            yield* settle;
            expect((yield* registry.state(LAPTOP)).phase).toBe("connected");
          }),
        );
        expect(disk.shells.has(LAPTOP)).toBe(true);
        expect(tokens(disk).toSorted()).toEqual(["lan-token", "new-token"]);
      }),
  );

  const withoutTokens = (disk: Disk, ...dropped: ReadonlyArray<string>) => {
    disk.document = {
      ...disk.document,
      credentials: disk.document.credentials.filter(
        ({ credential }) => !dropped.includes(credential.token),
      ),
    };
  };
  const LAN = "lan.example.test";

  it.effect.each(["revoked first", "revoked last"])(
    "forgets a machine whose other address has no token (%s)",
    (order) =>
      Effect.gen(function* () {
        const pairings = [pairing("old-token"), pairing("lost-token", LAN)];
        const disk = makeDisk(...(order === "revoked first" ? pairings : pairings.toReversed()));
        withoutTokens(disk, "lost-token");
        yield* launch(disk, accepting()).run((registry) =>
          Effect.gen(function* () {
            yield* until(registry, "blocked");
            yield* settle;
            expect(disk.shells.has(LAPTOP)).toBe(false);
            expect(tokens(disk)).toEqual([""]);
            // Blocked again: the emptied token is not written once more.
            const forgotten = disk.document;
            const retrying = yield* Effect.forkChild(until(registry, "connecting"));
            yield* settle;
            yield* registry.retryNow(LAPTOP);
            yield* Fiber.join(retrying);
            yield* until(registry, "blocked");
            yield* settle;
            expect(disk.document).toBe(forgotten);
          }),
        );
      }),
  );

  /** A machine that is off, or out of the network, does not answer at all. */
  const off = () => new Promise<Response>(() => {});
  /** In steps, so that each answer arrives before the next wait starts. */
  const pass = (minutes: number) =>
    Effect.forEach(
      Array.from({ length: minutes * 12 }),
      () => TestClock.adjust("5 seconds").pipe(Effect.andThen(settle)),
      { discard: true },
    );
  const unknownToken = () => refusal({ reason: "invalid_credential" });
  // Left out: another machine behind a silent first address, which backs off instead of blocking.
  it.effect.each([
    { other: "no token", order: "good first" },
    { other: "no token", order: "good last" },
    { other: "another machine", order: "good last" },
    { other: "an unknown token", order: "good first" },
    { other: "an unknown token", order: "good last" },
    { other: "no token, and a third one ended", order: "good first" },
    { other: "no token, and a third one ended", order: "good last" },
  ])("a blocked machine comes back once its good address answers: %o", ({ other, order }) =>
    Effect.gen(function* () {
      const third = other.includes("third") ? [pairing("old-token", "third.example.test")] : [];
      const pairings = [pairing("new-token"), ...third, pairing("lan-token", LAN)];
      const disk = makeDisk(...(order === "good first" ? pairings : pairings.toReversed()));
      if (other.startsWith("no token")) withoutTokens(disk, "lan-token");
      let on = false;
      let clears = 0;
      const app = launch(
        disk,
        {
          ticket: (token) =>
            token === "lan-token" ? unknownToken() : accepting("new-token").ticket(token, ""),
          descriptor: (host) => {
            if (host === "laptop.example.test" && !on) {
              return off();
            }
            if (host !== LAN || other !== "another machine") return undefined;
            return Response.json({
              environmentId: "someone-else",
              label: "Other",
              platform: { os: "linux", arch: "x64" },
              serverVersion: "0.0.0-test",
              capabilities: { repositoryIdentity: true },
            });
          },
        },
        { beforeClear: Effect.sync(() => void clears++) },
      );
      yield* app.run((registry) =>
        Effect.gen(function* () {
          const phases: Array<SupervisorConnectionState["phase"]> = [];
          yield* registry.stateChanges(LAPTOP).pipe(
            Stream.runForEach((state) => Effect.sync(() => void phases.push(state.phase))),
            Effect.forkScoped,
          );
          yield* pass(1);
          expect((yield* registry.state(LAPTOP)).phase).toBe("blocked");
          phases.length = 0;
          const asked = app.requests.length;
          yield* pass(10);
          expect(app.requests.length).toBeGreaterThan(asked);
          // The screen neither flickers nor names another failure between two retries.
          expect(new Set(phases)).toEqual(new Set(["blocked"]));
          phases.length = 0;
          on = true;
          yield* pass(6);
          expect(phases.filter((phase) => phase !== "blocked")).toEqual(["connected"]);
        }).pipe(Effect.scoped),
      );
      expect(clears).toBe(0);
      expect(disk.shells.has(LAPTOP)).toBe(true);
      expect(tokens(disk)).toContain("new-token");
    }),
  );

  it.effect("shows the retry that the user asks for on a blocked machine", () =>
    Effect.gen(function* () {
      const disk = makeDisk(pairing("new-token"), pairing("lan-token", LAN));
      withoutTokens(disk, "lan-token");
      yield* launch(disk, {
        ...accepting("new-token"),
        descriptor: (host) => (host === LAN ? undefined : off()),
      }).run((registry) =>
        Effect.gen(function* () {
          yield* pass(1);
          expect((yield* registry.state(LAPTOP)).phase).toBe("blocked");
          const connecting = yield* Effect.forkChild(until(registry, "connecting"));
          yield* settle;
          yield* registry.retryNow(LAPTOP);
          yield* Fiber.join(connecting);
        }),
      );
    }),
  );

  it.effect("stops asking once every address refuses the machine's access", () =>
    Effect.gen(function* () {
      const disk = makeDisk(pairing("new-token"), pairing("lan-token", LAN));
      let on = false;
      const app = launch(disk, {
        ticket: unknownToken,
        descriptor: (host) => (host === LAN || on ? undefined : off()),
      });
      yield* app.run((registry) =>
        Effect.gen(function* () {
          yield* pass(1);
          const { phase, retryAt } = yield* registry.state(LAPTOP);
          expect({ phase, retries: retryAt !== null }).toEqual({ phase: "blocked", retries: true });
          on = true;
          yield* pass(6);
          expect(yield* registry.state(LAPTOP)).toMatchObject({ phase: "blocked", retryAt: null });
          const asked = app.requests.length;
          yield* pass(20);
          expect(app.requests).toHaveLength(asked);
        }),
      );
      expect(disk.shells.has(LAPTOP)).toBe(true);
    }),
  );

  it.effect.each(["comes back", "has ended the access meanwhile"])(
    "a slow connection, then a cut, erase nothing by themselves: the machine %s",
    (outcome) =>
      Effect.gen(function* () {
        const disk = makeDisk(pairing("new-token"));
        let server: "good" | "slow" | "cut" | "back" = "good";
        let silentUpTo = 0;
        let opened = 0;
        let clears = 0;
        const app = launch(
          disk,
          {
            // While it is slow the host answers, but no new connection gets through.
            ticket: (token) => {
              if (server === "slow" || server === "cut") return off();
              return accepting(
                ...(server === "good" || outcome === "comes back" ? ["new-token"] : []),
              ).ticket(token, "");
            },
            descriptor: () => (server === "cut" ? off() : undefined),
          },
          {
            beforeClear: Effect.sync(() => void clears++),
            socketSilent: (number) => {
              opened = Math.max(opened, number);
              return number <= silentUpTo;
            },
          },
        );
        yield* app.run((registry) =>
          Effect.gen(function* () {
            yield* until(registry, "connected");
            yield* pass(1);
            expect(app.requests.filter((path) => path.includes("ticket"))).toHaveLength(1);
            silentUpTo = opened;
            for (const trouble of ["slow", "cut"] as const) {
              server = trouble;
              const asked = app.requests.length;
              yield* pass(5);
              expect(app.requests.length).toBeGreaterThan(asked);
              expect((yield* registry.state(LAPTOP)).phase).not.toBe("blocked");
              expect(isEnvironmentAccessEnded(LAPTOP)).toBe(false);
              expect(clears).toBe(0);
              expect(tokens(disk)).toEqual(["new-token"]);
              expect([...disk.shells.keys()]).toEqual([LAPTOP, DESK]);
            }
            server = "back";
            yield* pass(6);
            const kept = outcome === "comes back";
            expect((yield* registry.state(LAPTOP)).phase).toBe(kept ? "connected" : "blocked");
            expect(disk.shells.has(LAPTOP)).toBe(kept);
            expect(tokens(disk)).toEqual([kept ? "new-token" : ""]);
          }),
        );
      }),
  );

  it.effect("forgets what a second tab saved after the first one had emptied the token", () =>
    Effect.gen(function* () {
      const disk = makeDisk(pairing("old-token"));
      const answer = Promise.withResolvers<Response>();
      const asked = yield* Deferred.make<void>();
      const second = launch(disk, {
        ticket: () => {
          Deferred.doneUnsafe(asked, Effect.void);
          return answer.promise;
        },
      });
      yield* second.run((registry) =>
        Effect.gen(function* () {
          yield* Deferred.await(asked);
          yield* launch(disk, accepting()).run((first) =>
            until(first, "blocked").pipe(Effect.andThen(settle)),
          );
          expect(disk.shells.has(LAPTOP)).toBe(false);
          expect(tokens(disk)).toEqual([""]);
          // Each tab has its own gate, and this one has not heard of the refusal yet.
          setEnvironmentAccessEnded(LAPTOP, false);
          yield* second.cache.saveShell(LAPTOP, SNAPSHOT);
          expect(disk.shells.has(LAPTOP)).toBe(true);
          answer.resolve(ended("session_revoked"));
          yield* until(registry, "blocked");
          yield* settle;
        }),
      );
      expect([...disk.shells.keys()]).toEqual([DESK]);
    }),
  );

  it.effect("forgets data left beside an emptied token at the next launch, offline", () =>
    Effect.gen(function* () {
      const disk = makeDisk(pairing("old-token"));
      const blocked = (registry: EnvironmentRegistry.EnvironmentRegistry["Service"]) =>
        until(registry, "blocked").pipe(Effect.andThen(settle));
      yield* launch(disk, accepting()).run(blocked);
      expect(tokens(disk)).toEqual([""]);
      setEnvironmentAccessEnded(LAPTOP, false);
      disk.shells.set(LAPTOP, SNAPSHOT);
      yield* launch(disk, accepting(), { offline: true }).run(() => settle);
      expect([...disk.shells.keys()]).toEqual([DESK]);
    }),
  );

  it.effect("forgets the machine again once the address that replaced the ended one is gone", () =>
    Effect.gen(function* () {
      const disk = makeDisk(pairing("old-token"));
      const app = launch(disk, accepting("new-token"));
      yield* app.run((registry) =>
        Effect.gen(function* () {
          yield* until(registry, "blocked");
          yield* settle;
          expect(tokens(disk)).toEqual([""]);
          const lan = pairing("new-token", LAN);
          yield* registry.register(lan);
          yield* until(registry, "connected");
          yield* settle;
          yield* app.cache.saveShell(LAPTOP, SNAPSHOT);
          expect(disk.shells.has(LAPTOP)).toBe(true);
          yield* registry.removeRoute(LAPTOP, lan.target.connectionId);
          yield* until(registry, "blocked");
          yield* settle;
        }),
      );
      expect([...disk.shells.keys()]).toEqual([DESK]);
    }),
  );

  it.effect("forgets a machine whose SSH access had ended and cannot pair again", () =>
    Effect.gen(function* () {
      const disk = makeDisk(pairing("lan-token", LAN), SSH_PAIRING);
      disk.document = {
        ...disk.document,
        credentials: disk.document.credentials.map((saved) =>
          saved.connectionId === SSH_PAIRING.target.connectionId
            ? {
                ...saved,
                credential: new BearerConnectionCredential({
                  token: "old-token",
                  ended: "session_revoked",
                }),
              }
            : saved,
        ),
      };
      yield* launch(disk, accepting(), {
        prepareSsh: () =>
          Effect.fail(
            new ConnectionBlockedError({ reason: "authentication", detail: "Pairing refused." }),
          ),
      }).run((registry) => until(registry, "blocked").pipe(Effect.andThen(settle)));
      expect(disk.shells.has(LAPTOP)).toBe(false);
      expect(tokens(disk)).toEqual(["", ""]);
    }),
  );

  it.effect.each(["one token still good", "no token saved"])(
    "a machine blocked for another reason keeps everything (%s)",
    (saved) =>
      Effect.gen(function* () {
        const disk = makeDisk(pairing("old-token", LAN), SSH_PAIRING_NEW);
        if (saved === "no token saved") withoutTokens(disk, "old-token", "new-token");
        const before = tokens(disk).toSorted();
        let clears = 0;
        yield* launch(disk, accepting("new-token"), {
          beforeClear: Effect.sync(() => void clears++),
          prepareSsh: () =>
            Effect.fail(
              new ConnectionBlockedError({ reason: "configuration", detail: "Bad SSH config." }),
            ),
        }).run((registry) =>
          Effect.gen(function* () {
            yield* until(registry, "blocked");
            yield* settle;
            expect(isEnvironmentAccessEnded(LAPTOP)).toBe(false);
          }),
        );
        expect(disk.shells.has(LAPTOP)).toBe(true);
        expect(clears).toBe(0);
        expect(tokens(disk).toSorted()).toEqual(before);
      }),
  );

  it.effect("a machine that the platform provides keeps everything", () =>
    Effect.gen(function* () {
      const disk = makeDisk();
      yield* launch(disk, accepting()).run((registry) =>
        Effect.gen(function* () {
          yield* registry.reconcilePlatform([pairing("old-token")]);
          yield* until(registry, "blocked");
          yield* settle;
          expect(isEnvironmentAccessEnded(LAPTOP)).toBe(false);
        }),
      );
      expect(disk.shells.has(LAPTOP)).toBe(true);
      expect(tokens(disk)).toEqual(["old-token"]);
    }),
  );

  it.effect("an SSH machine that pairs again by itself loses nothing", () =>
    Effect.gen(function* () {
      const disk = makeDisk(SSH_PAIRING);
      yield* launch(disk, accepting("new-token"), {
        prepareSsh: () =>
          Effect.succeed({
            bootstrap: {
              target: SSH_TARGET,
              httpBaseUrl: "http://127.0.0.1:4010",
              wsBaseUrl: "ws://127.0.0.1:4010",
              pairingToken: null,
            },
            bearerToken: "new-token",
          }),
      }).run((registry) => until(registry, "connected").pipe(Effect.andThen(settle)));
      expect(disk.shells.has(LAPTOP)).toBe(true);
      expect(tokens(disk)).toEqual(["new-token"]);
    }),
  );

  it.effect("an SSH machine that could not pair again is forgotten, then heals on a retry", () =>
    Effect.gen(function* () {
      const disk = makeDisk(SSH_PAIRING);
      const offered: Array<string | undefined> = [];
      const app = launch(disk, accepting("new-token"), {
        prepareSsh: (input) => {
          offered.push(input.bearerToken);
          return input.bearerToken === undefined
            ? Effect.succeed({
                bootstrap: {
                  target: SSH_TARGET,
                  httpBaseUrl: "http://127.0.0.1:4010",
                  wsBaseUrl: "ws://127.0.0.1:4010",
                  pairingToken: null,
                },
                bearerToken: "new-token",
              })
            : Effect.fail(endedSessionError("session_revoked"));
        },
      });
      yield* app.run((registry) =>
        Effect.gen(function* () {
          yield* until(registry, "blocked");
          yield* settle;
          expect(disk.shells.has(LAPTOP)).toBe(false);
          expect(tokens(disk)).toEqual([""]);
          yield* registry.retryNow(LAPTOP);
          yield* until(registry, "connected");
          yield* settle;
          yield* app.cache.saveShell(LAPTOP, SNAPSHOT);
        }),
      );
      expect(offered).toEqual(["old-token", undefined]);
      expect(disk.shells.has(LAPTOP)).toBe(true);
      expect(tokens(disk)).toEqual(["new-token"]);
    }),
  );

  it.effect("an open screen shows nothing of the machine until it is paired again", () =>
    Effect.gen(function* () {
      const states = yield* SubscriptionRef.make("threads");
      const seen = yield* Queue.unbounded<string>();
      yield* SubscriptionRef.changes(states).pipe(
        emptyWhileAccessEnded(LAPTOP, "empty"),
        Stream.runForEach((state) => Queue.offer(seen, state)),
        Effect.forkScoped,
      );
      expect(yield* Queue.take(seen)).toBe("threads");
      setEnvironmentAccessEnded(LAPTOP, true);
      expect(yield* Queue.take(seen)).toBe("empty");
      yield* SubscriptionRef.set(states, "cached threads");
      expect(yield* Queue.take(seen)).toBe("empty");
      // Whatever arrived first is shown once the access is back.
      setEnvironmentAccessEnded(LAPTOP, false);
      expect(yield* Queue.take(seen)).toBe("cached threads");
    }).pipe(Effect.scoped),
  );

  it.effect("the emptied shell does not read as one that is still loading", () =>
    Effect.gen(function* () {
      const app = launch(makeDisk(pairing("old-token")), accepting());
      yield* app.run((registry) =>
        Effect.gen(function* () {
          yield* until(registry, "blocked");
          yield* settle;
          const shell = createEnvironmentShellAtoms(
            Atom.runtime(
              Layer.mergeAll(
                Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, registry),
                Layer.succeed(Persistence.EnvironmentCacheStore, app.cache),
                Layer.succeed(ShellSnapshotLoader.ShellSnapshotLoader, {
                  load: () => Effect.succeedNone,
                }),
              ),
            ),
          );
          const atoms = yield* Effect.acquireRelease(Effect.sync(AtomRegistry.make), (atoms) =>
            Effect.sync(() => atoms.dispose()),
          );
          const state = shell.stateValueAtom(LAPTOP);
          atoms.mount(state);
          expect(isEnvironmentShellPending(atoms.get(state))).toBe(true);
          yield* settle;
          expect(isEnvironmentShellPending(atoms.get(state))).toBe(false);
          expect(atoms.get(state)).toEqual(EMPTY_SHELL_STATE);
        }).pipe(Effect.scoped),
      );
    }),
  );
});
