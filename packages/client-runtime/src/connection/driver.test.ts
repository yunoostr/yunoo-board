import { EnvironmentId } from "@yunoo/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Socket from "effect/socket/Socket";
import * as TestClock from "effect/testing/TestClock";
import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import {
  DEMO_ENVIRONMENT_ID,
  demoPreparedConnection,
  demoRegistration,
} from "../demo/environment.ts";
import * as DemoSession from "../demo/session.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import * as RpcHttp from "../rpc/http.ts";
import * as RpcSession from "../rpc/session.ts";
import type { ConnectionCatalogEntry } from "./catalog.ts";
import * as ConnectionCredentialStore from "./credentialStore.ts";
import * as ConnectionProfileStore from "./profileStore.ts";
import * as ConnectionDriver from "./driver.ts";
import {
  BearerConnectionTarget,
  ConnectionBlockedError,
  ConnectionTransientError,
  PrimaryConnectionTarget,
  SshConnectionTarget,
  type PreparedConnection,
} from "./model.ts";
import * as ConnectionResolver from "./resolver.ts";

const sshTarget = (connectionId: string) =>
  new SshConnectionTarget({
    environmentId: EnvironmentId.make("environment-1"),
    label: "Test environment",
    connectionId,
  });

const ENTRY: ConnectionCatalogEntry = {
  target: sshTarget("ssh-first"),
  profile: Option.none(),
  enabled: true,
  alternateRoutes: [{ target: sshTarget("ssh-second"), profile: Option.none() }],
};

describe("ConnectionDriver", () => {
  it.effect("a silent route's network failure does not hide an answered route's refusal", () =>
    Effect.gen(function* () {
      const refused = new ConnectionBlockedError({
        reason: "authentication",
        hop: "server",
        detail: "Session token revoked.",
      });
      const attempted: Array<string> = [];
      const error = yield* ConnectionDriver.connectOverRoutes(
        ENTRY,
        (route) =>
          Effect.succeed<ConnectionDriver.RouteCheck>(
            route.target === ENTRY.target ? "answered" : "silent",
          ),
        (route) => {
          attempted.push(route.target.label);
          return route.target === ENTRY.target
            ? Effect.fail(refused)
            : Effect.fail(
                new ConnectionTransientError({ reason: "transport", detail: "Timed out." }),
              );
        },
      ).pipe(Effect.scoped, Effect.flip);

      // A refusal does not retry, so the silent route still gets its chance to connect.
      expect(attempted).toHaveLength(2);
      expect(error).toBe(refused);
    }),
  );

  it.effect.each([
    { refusedId: "bearer:lan", reason: "authentication", retries: true },
    { refusedId: "bearer:lan", reason: "configuration", retries: true },
    // The address that is out of reach would send the credential that was just refused.
    { refusedId: "bearer:tailnet", reason: "authentication", retries: false },
    { refusedId: "bearer:tailnet", reason: "permission", retries: false },
    { refusedId: "bearer:tailnet", reason: "configuration", retries: true },
    // Another try would ask for the password that the user has just declined.
    { refusedId: "ssh:laptop", reason: "authentication", retries: false },
  ] as const)(
    "says whether an unreachable address can still help: %o",
    ({ refusedId, reason, retries }) =>
      Effect.gen(function* () {
        const environment = { environmentId: EnvironmentId.make("environment-1"), label: "Host" };
        const away = new BearerConnectionTarget({
          ...environment,
          connectionId: "learned:environment-1:https://away.example.test@bearer:tailnet",
        });
        const refusing =
          refusedId === "ssh:laptop"
            ? sshTarget(refusedId)
            : new BearerConnectionTarget({ ...environment, connectionId: refusedId });
        const error = yield* ConnectionDriver.connectOverRoutes(
          {
            target: away,
            profile: Option.none(),
            enabled: true,
            alternateRoutes: [{ target: refusing, profile: Option.none() }],
          },
          (route) => Effect.succeed(route.target === away ? "silent" : "answered"),
          (route) =>
            Effect.fail(
              route.target === away
                ? new ConnectionTransientError({ reason: "transport", detail: "Timed out." })
                : new ConnectionBlockedError({ reason, hop: "server", detail: "Refused." }),
            ),
        ).pipe(Effect.scoped, Effect.flip);
        expect(error).toMatchObject({ reason, hop: "server", detail: "Refused." });
        expect("otherRouteUnreachable" in error).toBe(retries);
      }),
  );

  it.effect("connects over a late-answering route without waiting for still-silent routes", () =>
    Effect.gen(function* () {
      const environment = { environmentId: EnvironmentId.make("environment-1"), label: "Host" };
      const dead = new BearerConnectionTarget({ ...environment, connectionId: "dead-tailnet" });
      const slow = new BearerConnectionTarget({ ...environment, connectionId: "slow-lan" });
      const connection = {
        prepared: { target: slow } as PreparedConnection,
        session: {} as RpcSession.RpcSession,
      };
      let deadCheckInterrupted = false;
      const attempted: Array<string> = [];

      const fiber = yield* ConnectionDriver.connectOverRoutes(
        {
          target: dead,
          profile: Option.none(),
          enabled: true,
          alternateRoutes: [{ target: slow, profile: Option.none() }],
        },
        (route) =>
          route.target === dead
            ? Effect.sleep("2500 millis").pipe(
                Effect.as<ConnectionDriver.RouteCheck>("silent"),
                Effect.onInterrupt(() =>
                  Effect.sync(() => {
                    deadCheckInterrupted = true;
                  }),
                ),
              )
            : Effect.sleep("600 millis").pipe(Effect.as<ConnectionDriver.RouteCheck>("answered")),
        (route) => {
          attempted.push(route.target === dead ? "dead-tailnet" : "slow-lan");
          return Effect.succeed(connection);
        },
      ).pipe(Effect.scoped, Effect.forkChild);

      yield* TestClock.adjust("600 millis");

      const exit = fiber.pollUnsafe();
      expect(exit && Exit.isSuccess(exit) ? exit.value.prepared : undefined).toBe(
        connection.prepared,
      );
      expect(attempted).toEqual(["slow-lan"]);
      expect(deadCheckInterrupted).toBe(true);
    }),
  );

  describe("direct-header bearer handshake diagnosis", () => {
    const environmentId = EnvironmentId.make("environment-1");
    const target = new BearerConnectionTarget({
      environmentId,
      label: "Mac mini",
      connectionId: "bearer-1",
    });
    const primary = new PrimaryConnectionTarget({
      environmentId,
      label: "Mac mini",
      httpBaseUrl: "https://host.example.test",
      wsBaseUrl: "wss://host.example.test",
    });
    const entry: ConnectionCatalogEntry = {
      target,
      profile: Option.none(),
      enabled: true,
      alternateRoutes: [],
    };
    const transportFailure = new ConnectionTransientError({
      reason: "transport",
      detail: "Mac mini could not establish a WebSocket connection.",
      hop: "server",
    });

    const makeDriverLayer = (input: {
      readonly socketHeaders?: Readonly<Record<string, string>>;
      /** The browser's own server, whose cookie no script can read. */
      readonly cookie?: boolean;
      readonly fetchResponse: () => Promise<Response>;
    }) => {
      const fetchCalls: Array<string> = [];
      const prepared: PreparedConnection = {
        environmentId,
        label: "Mac mini",
        httpBaseUrl: "https://host.example.test",
        socketUrl: "wss://host.example.test/ws",
        ...(input.socketHeaders ? { socketHeaders: input.socketHeaders } : {}),
        httpAuthorization: input.cookie ? null : { _tag: "Bearer", token: "legacy-bearer-token" },
        target: input.cookie ? primary : target,
      };
      const layer = ConnectionDriver.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(ConnectionResolver.ConnectionResolver, {
              prepare: () => Effect.succeed(prepared),
              prepareForUpdate: () => Effect.die("unused"),
            }),
            Layer.succeed(RpcSession.RpcSessionFactory, {
              connect: () =>
                Effect.succeed({
                  ready: Effect.fail(transportFailure),
                } as unknown as RpcSession.RpcSession),
            }),
            Layer.succeed(RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization, {
              authorizeBearer: () => Effect.die("unused"),
              rememberCheckedDescriptor: () => Effect.void,
            }),
            ConnectionCredentialStore.layerMemory(),
            FetchHttpClient.layer.pipe(
              Layer.provide(
                Layer.succeed(FetchHttpClient.Fetch, (url) => {
                  fetchCalls.push(String(url));
                  return input.fetchResponse();
                }),
              ),
            ),
          ),
        ),
      );
      return { layer, fetchCalls };
    };

    it.effect.each([
      { credentialFailureReason: "session_expired", expectedCause: "session_expired" },
      { credentialFailureReason: "session_revoked", expectedCause: "session_revoked" },
    ] as const)(
      "probes /api/auth/websocket-ticket/rpc on direct-header bearer handshake failure ($credentialFailureReason)",
      ({ credentialFailureReason, expectedCause }) =>
        Effect.gen(function* () {
          const { layer, fetchCalls } = makeDriverLayer({
            socketHeaders: { authorization: "Bearer legacy-bearer-token" },
            fetchResponse: () =>
              Promise.resolve(
                Response.json(
                  {
                    _tag: "EnvironmentAuthInvalidError",
                    code: "auth_invalid",
                    reason: "invalid_credential",
                    credentialFailureReason,
                    traceId: `trace-${credentialFailureReason}`,
                  },
                  { status: 401 },
                ),
              ),
          });

          const error = yield* Effect.gen(function* () {
            const driver = yield* ConnectionDriver.ConnectionDriver;
            return yield* driver.connect(entry, () => Effect.void);
          }).pipe(Effect.scoped, Effect.provide(layer), Effect.flip);

          expect(error).toMatchObject({
            _tag: "ConnectionBlockedError",
            reason: "authentication",
            failureCause: expectedCause,
            hop: "server",
            traceId: `trace-${credentialFailureReason}`,
          });
          expect(fetchCalls).toEqual(["https://host.example.test/api/auth/websocket-ticket/rpc"]);
        }),
    );

    it.effect(
      "keeps the transport error when the bearer credential is still valid on the probe",
      () =>
        Effect.gen(function* () {
          const { layer, fetchCalls } = makeDriverLayer({
            socketHeaders: { authorization: "Bearer legacy-bearer-token" },
            fetchResponse: () =>
              Promise.resolve(
                Response.json({
                  ticket: "still-valid-ticket",
                  expiresAt: "2026-06-06T01:00:00.000Z",
                }),
              ),
          });

          const error = yield* Effect.gen(function* () {
            const driver = yield* ConnectionDriver.ConnectionDriver;
            return yield* driver.connect(entry, () => Effect.void);
          }).pipe(Effect.scoped, Effect.provide(layer), Effect.flip);

          expect(error).toBe(transportFailure);
          expect(fetchCalls).toEqual(["https://host.example.test/api/auth/websocket-ticket/rpc"]);
        }),
    );

    it.effect("does not probe on transport failure when socketHeaders are absent", () =>
      Effect.gen(function* () {
        const { layer, fetchCalls } = makeDriverLayer({
          fetchResponse: () => Promise.reject(new Error("unexpected probe")),
        });

        const error = yield* Effect.gen(function* () {
          const driver = yield* ConnectionDriver.ConnectionDriver;
          return yield* driver.connect(entry, () => Effect.void);
        }).pipe(Effect.scoped, Effect.provide(layer), Effect.flip);

        expect(error).toBe(transportFailure);
        expect(fetchCalls).toEqual([]);
      }),
    );

    const authInvalid = (body: object) => () =>
      Promise.resolve(
        Response.json(
          {
            _tag: "EnvironmentAuthInvalidError",
            code: "auth_invalid",
            traceId: "trace",
            ...body,
          },
          { status: 401 },
        ),
      );
    it.effect.each([
      {
        name: "a revoked session",
        fetchResponse: authInvalid({
          reason: "invalid_credential",
          credentialFailureReason: "session_revoked",
        }),
        ended: true,
      },
      {
        name: "an expired session",
        fetchResponse: authInvalid({
          reason: "invalid_credential",
          credentialFailureReason: "session_expired",
        }),
        ended: true,
      },
      // The browser dropped the cookie, or a proxy did: the socket's own failure stands.
      {
        name: "a missing cookie",
        fetchResponse: authInvalid({ reason: "missing_credential" }),
        ended: false,
      },
      {
        name: "a proxy's 401",
        fetchResponse: () => Promise.resolve(new Response("<h1>Sign in</h1>", { status: 401 })),
        ended: false,
      },
      {
        name: "an outage",
        fetchResponse: () => Promise.reject(new TypeError("Failed to fetch")),
        ended: false,
      },
    ])("asks once why a cookie's socket was refused: $name", ({ fetchResponse, ended }) =>
      Effect.gen(function* () {
        const { layer, fetchCalls } = makeDriverLayer({ cookie: true, fetchResponse });

        const error = yield* Effect.gen(function* () {
          const driver = yield* ConnectionDriver.ConnectionDriver;
          return yield* driver.connect({ ...entry, target: primary }, () => Effect.void);
        }).pipe(Effect.scoped, Effect.provide(layer), Effect.flip);

        if (ended) expect(error).toMatchObject({ reason: "authentication", hop: "server" });
        else expect(error).toBe(transportFailure);
        expect(fetchCalls).toEqual(["https://host.example.test/api/auth/websocket-ticket/rpc"]);
      }),
    );
  });

  describe("demo environment", () => {
    /** The real driver, resolver and RPC session, over an HTTP client and sockets that only record. */
    const makeRecordingLayer = () => {
      const requests: Array<string> = [];
      const sockets: Array<string> = [];
      const layerHttp = RpcHttp.layerRemoteHttpClient(((input) => {
        requests.push(input instanceof Request ? input.url : String(input));
        return Promise.reject(new Error("no network in this test"));
      }) satisfies typeof fetch);
      const layerSockets = Layer.succeed(Socket.WebSocketConstructor, (url) => {
        sockets.push(String(url));
        throw new Error("no socket in this test");
      });
      const layerStores = Layer.mergeAll(
        Layer.succeed(ConnectionProfileStore.ConnectionProfileStore, {
          get: () => Effect.succeedNone,
          put: () => Effect.void,
          remove: () => Effect.void,
        }),
        ConnectionCredentialStore.layerMemory(),
        Layer.succeed(ClientCapabilities.PrimaryEnvironmentAuth, {
          bearerToken: Effect.succeedNone,
        }),
        Layer.succeed(ClientCapabilities.ClientPresentation, {
          metadata: { label: "Test Client", deviceType: "mobile", surface: "mobile" },
        }),
        Layer.succeed(ClientCapabilities.SshEnvironmentGateway, {
          provision: () => Effect.die("unused"),
          prepare: () => Effect.die("unused"),
          disconnect: () => Effect.void,
        }),
      );
      const layerRemote = RemoteEnvironmentAuthorization.layer.pipe(
        Layer.provide(Layer.merge(layerHttp, layerStores)),
      );
      const layer = ConnectionDriver.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            ConnectionResolver.layer.pipe(Layer.provide(layerStores)),
            RpcSession.layer({}).pipe(Layer.provide(layerSockets)),
            DemoSession.layer,
          ),
        ),
        Layer.provide(Layer.mergeAll(layerRemote, layerHttp, layerStores)),
      );
      return { layer, requests, sockets };
    };

    const entryOf = (
      registration: ReturnType<typeof demoRegistration>,
    ): ConnectionCatalogEntry => ({
      target: registration.target,
      profile: Option.some(registration.profile),
      enabled: true,
    });

    it.effect("connects, gets ready and checks its host without one request or socket", () => {
      const { layer, requests, sockets } = makeRecordingLayer();
      return Effect.gen(function* () {
        const driver = yield* ConnectionDriver.ConnectionDriver;
        const entry = entryOf(demoRegistration("Demo"));
        const connection = yield* driver.connect(entry, () => Effect.void);
        yield* connection.session.ready;
        expect(yield* driver.checkHost(connection.prepared)).toBe("answered");

        expect(requests).toEqual([]);
        expect(sockets).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(layer));
    });

    it.effect("checks the host of a real environment at the same address over HTTP", () => {
      const { layer, requests, sockets } = makeRecordingLayer();
      return Effect.gen(function* () {
        const driver = yield* ConnectionDriver.ConnectionDriver;
        const demo = demoRegistration("Demo");
        const target = new BearerConnectionTarget({
          environmentId: EnvironmentId.make("environment-real"),
          label: "Real",
          connectionId: "real",
        });
        expect(DEMO_ENVIRONMENT_ID).not.toBe(target.environmentId);
        const prepared = { ...demoPreparedConnection(target), target };

        expect(yield* driver.checkHost(prepared)).toBe("silent");
        expect(requests).toEqual([`${demo.profile.httpBaseUrl}/.well-known/yunoo/environment`]);
        expect(sockets).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(layer));
    });
  });
});
