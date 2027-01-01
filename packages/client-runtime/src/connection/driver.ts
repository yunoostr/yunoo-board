import { msg } from "gt-i18n";
import { translatableDetail } from "../errors/translatable.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";

import type { ConnectionCatalogEntry, ConnectionRoute } from "./catalog.ts";
import type {
  ConnectionAttemptError,
  ConnectionAttemptStage,
  PreparedConnection,
} from "./model.ts";
import { ConnectionBlockedError, ConnectionTransientError } from "./model.ts";
import { endedSessionCause, isHostCredentialRefusal, mapRemoteEnvironmentError } from "./errors.ts";
import * as ConnectionCredentialStore from "./credentialStore.ts";
import * as ConnectionResolver from "./resolver.ts";
import {
  connectionRouteId,
  connectionRoutes,
  credentialConnectionId,
  routeEntry,
  routeHttpBaseUrl,
  routeKeepsItsHost,
  sendsTokenInClear,
  usableRoutes,
} from "./routes.ts";
import { issueRemoteWebSocketTicket } from "../authorization/remote.ts";
import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import * as RpcSession from "../rpc/session.ts";
import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";
import { demoPreparedConnection, isDemoEnvironment } from "../demo/environment.ts";
import * as DemoService from "../demo/service.ts";

export type ConnectionDriverProgress =
  | {
      readonly stage: "preparing";
    }
  | {
      readonly stage: Exclude<ConnectionAttemptStage, "preparing">;
      readonly prepared: PreparedConnection;
      readonly session?: RpcSession.RpcSession;
    };

export interface RouteConnection {
  readonly prepared: PreparedConnection;
  readonly session: RpcSession.RpcSession;
}

export interface EnvironmentConnectionLease extends RouteConnection {
  /** Saved routes whose host refused this device's credential before another route connected. */
  readonly refusedRouteIds: ReadonlyArray<string>;
}

export type RouteCheck = "answered" | "silent" | "unchecked";
/**
 * "unprepared" means the route answered its check but could not be prepared;
 * "refused" means its host refused this device's credential.
 */
export type RoutePreflight = "ready" | "refused" | "unprepared" | "silent" | "unchecked";

export type RouteOrder = "responsive" | "saved";

/**
 * "saved" waits for each route's check in saved order instead of giving
 * routes a shared head start, trading a slower fallback for saved priority.
 */
export const ConnectionRouteOrder = Context.Reference<RouteOrder>(
  "@yunoo/client-runtime/connection/driver/ConnectionRouteOrder",
  { defaultValue: () => "responsive" },
);

const ROUTE_CHECK_TIMEOUT_MS = 2_500;
// Preferred routes share one head start, so a fallback does not wait the full
// probe timeout for a LAN the device has already left.
const ROUTE_CHECK_HEAD_START_MS = 500;

export class ConnectionDriver extends Context.Service<
  ConnectionDriver,
  {
    readonly connect: (
      entry: ConnectionCatalogEntry,
      reportProgress: (progress: ConnectionDriverProgress) => Effect.Effect<void>,
    ) => Effect.Effect<EnvironmentConnectionLease, ConnectionAttemptError, Scope.Scope>;
    readonly preflight: (
      entry: ConnectionCatalogEntry,
      route: ConnectionRoute,
    ) => Effect.Effect<RoutePreflight>;
    /** Asks the host behind a live session to answer a fresh request on the session's own origin. */
    readonly checkHost: (prepared: PreparedConnection) => Effect.Effect<RouteCheck>;
  }
>()("@yunoo/client-runtime/connection/driver/ConnectionDriver") {}

/** The credential itself is refused or missing, so no other address accepts it either. */
const isCredentialRefusal = (failure: ConnectionAttemptError) =>
  (failure.reason === "authentication" || failure.reason === "permission") &&
  failure.failureCause !== "clock_skew" &&
  failure.failureCause !== "missing_credential";

export const connectOverRoutes = Effect.fn("ConnectionDriver.connectOverRoutes")(function* <R>(
  entry: ConnectionCatalogEntry,
  checkRoute: (route: ConnectionRoute) => Effect.Effect<RouteCheck>,
  connectRoute: (
    route: ConnectionRoute,
  ) => Effect.Effect<RouteConnection, ConnectionAttemptError, R | Scope.Scope>,
  routeOrder: RouteOrder = "responsive",
) {
  const routes = usableRoutes(entry);
  const attemptScope = yield* Scope.Scope;
  let transient: ConnectionAttemptError | undefined;
  // Kept when `transient` is set aside below.
  let firstTransient: ConnectionAttemptError | undefined;
  let blocked: ConnectionAttemptError | undefined;
  // Decides only when nothing else does: another access may be good and just out of reach.
  let ended: ConnectionAttemptError | undefined;
  const refusedRouteIds: Array<string> = [];
  const endedCredentials = new Set<string>();
  const refusedCredentials = new Set<string>();
  const unreachableCredentials = new Set<string>();
  let sshRefused = false;
  // An incompatible server is the same server on every route, and so is one that ended the
  // session of every credential saved for it.
  const isFinal = (failure: ConnectionAttemptError) =>
    failure.reason === "unsupported" ||
    (endedSessionCause(failure) !== null &&
      connectionRoutes(entry).every(({ target }) =>
        endedCredentials.has(credentialConnectionId(connectionRouteId(target))),
      ));
  // Each route gets its own scope so a half-open session closes before the next try.
  const attempt = Effect.fnUntraced(function* (route: ConnectionRoute) {
    const routeScope = yield* Scope.fork(attemptScope);
    const result = yield* connectRoute(route).pipe(
      Scope.provide(routeScope),
      Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : Scope.close(routeScope, exit))),
      Effect.result,
    );
    if (result._tag === "Failure") {
      const credentialId = credentialConnectionId(connectionRouteId(route.target));
      if (result.failure._tag === "ConnectionTransientError") {
        transient ??= result.failure;
        firstTransient ??= result.failure;
        unreachableCredentials.add(credentialId);
      } else if (endedSessionCause(result.failure) !== null) {
        ended ??= result.failure;
        endedCredentials.add(credentialId);
      } else {
        blocked ??= result.failure;
        if (route.target._tag === "SshConnectionTarget") sshRefused = true;
        if (isCredentialRefusal(result.failure)) refusedCredentials.add(credentialId);
      }
      if (isHostCredentialRefusal(result.failure))
        refusedRouteIds.push(connectionRouteId(route.target));
    }
    return result;
  });
  if (routes.length === 1) {
    const result = yield* attempt(routes[0]!);
    if (result._tag === "Failure") return yield* result.failure;
    return { ...result.success, refusedRouteIds };
  }
  const checks = yield* Effect.forEach(routes, (route) => Effect.forkChild(checkRoute(route)));
  const headStart =
    routeOrder === "responsive"
      ? yield* Effect.forkChild(Effect.sleep(ROUTE_CHECK_HEAD_START_MS))
      : undefined;
  const silent: Array<{ readonly route: ConnectionRoute; readonly index: number }> = [];
  const stillSilent: typeof silent = [];
  for (const [index, route] of routes.entries()) {
    const checked = Fiber.join(checks[index]!);
    const check = yield* headStart === undefined
      ? checked
      : Effect.raceFirst(checked, Fiber.join(headStart).pipe(Effect.as<RouteCheck>("silent")));
    if (check === "silent") {
      (headStart === undefined ? stillSilent : silent).push({ route, index });
      continue;
    }
    const result = yield* attempt(route);
    if (result._tag === "Success") return { ...result.success, refusedRouteIds };
    if (isFinal(result.failure)) return yield* result.failure;
  }
  while (silent.length > 0) {
    const { candidate, position, check } = yield* Effect.raceAllFirst(
      silent.map((candidate, position) =>
        Fiber.join(checks[candidate.index]!).pipe(
          Effect.map((check) => ({ candidate, position, check })),
        ),
      ),
    );
    silent.splice(position, 1);
    if (check === "silent") {
      stillSilent.push(candidate);
      continue;
    }
    const result = yield* attempt(candidate.route);
    if (result._tag === "Success") return { ...result.success, refusedRouteIds };
    if (isFinal(result.failure)) return yield* result.failure;
  }
  stillSilent.sort((left, right) => left.index - right.index);
  for (const { route } of stillSilent) {
    // A route still silent after its whole check can hold the attempt open far
    // longer than the check did. Once another route failed in a way that
    // retries, the retry reaches it sooner than waiting here would.
    if (transient !== undefined) break;
    const result = yield* attempt(route);
    if (result._tag === "Success") return { ...result.success, refusedRouteIds };
    if (isFinal(result.failure)) return yield* result.failure;
    // A route that never answered cannot explain why a host that answered refused.
    if (blocked !== undefined) transient = undefined;
  }
  // Trying again helps only an address whose own access was not refused elsewhere. It would also
  // ask for an SSH password the user has just declined, so a refused SSH access waits for them.
  if (
    transient === undefined &&
    blocked?._tag === "ConnectionBlockedError" &&
    !sshRefused &&
    [...unreachableCredentials].some(
      (id) => !refusedCredentials.has(id) && !endedCredentials.has(id),
    )
  ) {
    return yield* new ConnectionBlockedError({ ...blocked, otherRouteUnreachable: true });
  }
  return yield* (
    transient ??
    blocked ??
    firstTransient ??
    ended ??
    new ConnectionTransientError({
      reason: "endpoint-unavailable",
      ...translatableDetail(
        msg`${{ host: entry.target.label }} did not answer on any saved route.`,
      ),
    })
  );
});

const preflightRoute = (
  check: Effect.Effect<RouteCheck>,
  prepare: Effect.Effect<unknown, ConnectionAttemptError>,
): Effect.Effect<RoutePreflight> =>
  check.pipe(
    Effect.filterOrElse(
      (check): check is Exclude<RouteCheck, "answered"> => check !== "answered",
      () =>
        prepare.pipe(
          Effect.as<RoutePreflight>("ready"),
          Effect.catch((error) =>
            Effect.succeed<RoutePreflight>(
              isHostCredentialRefusal(error) ? "refused" : "unprepared",
            ),
          ),
        ),
    ),
  );

/** @public */
export const make = Effect.gen(function* () {
  const resolver = yield* ConnectionResolver.ConnectionResolver;
  const sessions = yield* RpcSession.RpcSessionFactory;
  const remote = yield* RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization;
  const credentials = yield* ConnectionCredentialStore.ConnectionCredentialStore;
  const routeOrder = yield* ConnectionRouteOrder;
  const httpClient = yield* HttpClient.HttpClient;
  const demo = yield* Effect.serviceOption(DemoService.DemoEnvironment);

  // The descriptor is public, so this sends no credential to whatever
  // answers at a saved LAN address on a different network.
  const checkDescriptor = (httpBaseUrl: string, environmentId: string, keepsItsHost: boolean) =>
    fetchRemoteEnvironmentDescriptor({
      httpBaseUrl,
      timeoutMs: ROUTE_CHECK_TIMEOUT_MS,
      hedge: false,
    }).pipe(
      Effect.option,
      // The connect this check leads to skips its own read. Every answer, even a
      // failure, replaces what an older check remembered.
      Effect.tap((descriptor) =>
        remote.rememberCheckedDescriptor(httpBaseUrl, descriptor, keepsItsHost),
      ),
      Effect.map((descriptor): RouteCheck =>
        Option.exists(descriptor, (value) => value.environmentId === environmentId)
          ? "answered"
          : "silent",
      ),
      // A cached descriptor would answer for a host that cannot be reached.
      Effect.provideService(FetchHttpClient.RequestInit, { cache: "no-store" }),
      Effect.provideService(HttpClient.HttpClient, httpClient),
    );

  const checkRoute = (entry: ConnectionCatalogEntry, route: ConnectionRoute) => {
    const httpBaseUrl = routeHttpBaseUrl(route);
    if (httpBaseUrl === null) return Effect.succeed<RouteCheck>("unchecked");
    return checkDescriptor(httpBaseUrl, entry.target.environmentId, routeKeepsItsHost(route)).pipe(
      Effect.withSpan("ConnectionDriver.checkRoute", {
        attributes: { "connection.target.kind": route.target._tag },
      }),
    );
  };

  const checkHost = (prepared: PreparedConnection) =>
    isDemoEnvironment(prepared.environmentId)
      ? Effect.succeed<RouteCheck>("answered")
      : checkHostOverHttp(prepared);
  const checkHostOverHttp = (prepared: PreparedConnection) =>
    checkDescriptor(
      prepared.httpBaseUrl,
      prepared.environmentId,
      prepared.httpBaseUrl.startsWith("https:"),
    ).pipe(
      Effect.withSpan("ConnectionDriver.checkHost", {
        attributes: { "connection.target.kind": prepared.target._tag },
      }),
    );

  const diagnoseHandshakeFailure = (
    prepared: PreparedConnection,
    transportError: ConnectionAttemptError,
  ) => {
    // A WebSocket authorized by its own header, or by the browser's cookie, skips
    // /api/auth/websocket-ticket on the happy path, so an HTTP 401/403 upgrade rejection
    // surfaces as a generic transport error until probed. One probe per failed attempt, whose
    // retry delay it follows.
    const bearerToken = prepared.httpAuthorization?.token;
    if (bearerToken === undefined) {
      if (prepared.target._tag !== "PrimaryConnectionTarget") return Effect.fail(transportError);
    } else if (prepared.socketHeaders === undefined) return Effect.fail(transportError);
    return issueRemoteWebSocketTicket({
      httpBaseUrl: prepared.httpBaseUrl,
      ...(bearerToken === undefined ? {} : { bearerToken }),
      use: "rpc",
      timeoutMs: ROUTE_CHECK_TIMEOUT_MS,
    }).pipe(
      Effect.mapError(mapRemoteEnvironmentError),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.matchEffect({
        onSuccess: () => Effect.fail(transportError),
        onFailure: (mapped) => {
          if (bearerToken === undefined) {
            // Without a cookie the answer cannot tell a proxy that strips it from a sign-out.
            return Effect.fail(endedSessionCause(mapped) === null ? transportError : mapped);
          }
          if (
            mapped._tag !== "ConnectionBlockedError" ||
            (mapped.reason !== "authentication" && mapped.reason !== "permission")
          )
            return Effect.fail(transportError);
          return ConnectionCredentialStore.recordRefusal(
            credentials,
            credentialConnectionId(connectionRouteId(prepared.target)),
            bearerToken,
            mapped,
          ).pipe(Effect.flatMap(Effect.fail));
        },
      }),
    );
  };

  const connect = Effect.fn("ConnectionDriver.connect")(function* (
    entry: ConnectionCatalogEntry,
    reportProgress: (progress: ConnectionDriverProgress) => Effect.Effect<void>,
  ) {
    const target = entry.target;
    if (isDemoEnvironment(target.environmentId) && Option.isSome(demo)) {
      yield* reportProgress({ stage: "preparing" });
      const { makeDemoSession } = yield* DemoService.loadDemoSession;
      const session = yield* makeDemoSession(yield* demo.value.store, target);
      return { prepared: demoPreparedConnection(target), session, refusedRouteIds: [] };
    }
    yield* Effect.annotateCurrentSpan({
      "connection.environment.id": target.environmentId,
      "connection.target.kind": target._tag,
      "connection.route.count": connectionRoutes(entry).length,
    });
    yield* reportProgress({ stage: "preparing" });
    return yield* connectOverRoutes(
      entry,
      (route) => checkRoute(entry, route),
      Effect.fnUntraced(function* (route) {
        yield* reportProgress({ stage: "preparing" });
        const prepared = yield* resolver.prepare(routeEntry(entry, route));
        const session = yield* Effect.gen(function* () {
          yield* reportProgress({ stage: "opening", prepared });
          const opened = yield* sessions.connect(prepared);
          yield* reportProgress({ stage: "synchronizing", prepared, session: opened });
          yield* opened.ready;
          return opened;
        }).pipe(
          Effect.catchIf(
            (error) => error._tag === "ConnectionTransientError" && error.reason === "transport",
            (transportError) => diagnoseHandshakeFailure(prepared, transportError),
          ),
        );
        return { prepared, session } satisfies RouteConnection;
      }),
      routeOrder,
    );
  });

  const preflight = (entry: ConnectionCatalogEntry, route: ConnectionRoute) =>
    isDemoEnvironment(entry.target.environmentId)
      ? Effect.succeed<RoutePreflight>("ready")
      : preflightOverHttp(entry, route);
  const preflightOverHttp = (entry: ConnectionCatalogEntry, route: ConnectionRoute) =>
    preflightRoute(
      sendsTokenInClear(connectionRoutes(entry), route)
        ? Effect.succeed("silent" as const)
        : checkRoute(entry, route),
      resolver.prepare(routeEntry(entry, route)),
    ).pipe(Effect.withSpan("ConnectionDriver.preflight"));

  return ConnectionDriver.of({ connect, preflight, checkHost });
});

export const layer = Layer.effect(ConnectionDriver, make);
