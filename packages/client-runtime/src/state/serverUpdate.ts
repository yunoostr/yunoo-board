import { type EnvironmentId, ServerUpdateRefusal, type ServerUpdateStatus } from "@yunoo/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { HttpClient } from "effect/http";
import { Atom } from "effect/reactivity";

import type { PreparedConnection } from "../connection/model.ts";
import * as ConnectionResolver from "../connection/resolver.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import { routeEntry, usableRoutes } from "../connection/routes.ts";
import { executeAuthenticatedEnvironmentHttpRequest } from "./environmentHttpAuth.ts";
import { createAtomCommandScheduler, createRuntimeCommand } from "./runtime.ts";

const REQUEST_TIMEOUT_MS = 30_000;
const POLL_EVERY = Duration.seconds(2);
// A first start on a new version runs its database migrations before it answers.
const RESTART_TIMEOUT = Duration.minutes(10);

const ServerUpdateFailureReason = Schema.Literals([
  "forbidden",
  "not-a-service",
  "desktop-managed",
  "up-to-date",
  "in-progress",
  "github-unreachable",
  "launch-failed",
  "unreachable",
  "timeout",
  "failed",
]);
export type ServerUpdateFailureReason = typeof ServerUpdateFailureReason.Type;

export class ServerUpdateFailed extends Schema.TaggedError<ServerUpdateFailed>()(
  "ServerUpdateFailed",
  {
    reason: ServerUpdateFailureReason,
    /** The server's own words, when its update ran and failed. */
    detail: Schema.optionalKey(Schema.String),
  },
) {}

export type ServerUpdateState =
  | { readonly status: "idle" }
  | { readonly status: "updating" }
  | {
      readonly status: "failed";
      readonly reason: ServerUpdateFailureReason;
      readonly detail?: string;
    };

const isRefusal = Schema.is(ServerUpdateRefusal);

export const serverUpdateStateAtom = Atom.family((_environmentId: EnvironmentId) =>
  Atom.make<ServerUpdateState>({ status: "idle" }).pipe(Atom.keepAlive),
);

/** The update route is plain HTTP, so it is reached even when the protocol gate blocks the socket. */
const reachServer = Effect.fn("clientRuntime.serverUpdate.reach")(function* (
  environmentId: EnvironmentId,
) {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const resolver = yield* ConnectionResolver.ConnectionResolver;
  const entry = (yield* SubscriptionRef.get(registry.entries)).get(environmentId);
  if (entry === undefined) {
    return yield* new EnvironmentRegistry.EnvironmentNotRegisteredError({ environmentId });
  }
  const { prepared } = yield* Effect.firstSuccessOf(
    usableRoutes(entry).map((route) => resolver.prepareForUpdate(routeEntry(entry, route))),
  );
  return prepared;
});

const fetchStatus = (prepared: PreparedConnection) =>
  executeAuthenticatedEnvironmentHttpRequest({
    prepared,
    group: "serverUpdate",
    url: (urls) => urls.status(),
    timeoutMs: REQUEST_TIMEOUT_MS,
    request: ({ client, headers }) => client.status({ headers }),
  });

/** What the server answers this device; fails when it has no update route or refuses it. */
export const describeServerUpdate = (environmentId: EnvironmentId) =>
  reachServer(environmentId).pipe(Effect.flatMap(fetchStatus));

const fail = (reason: ServerUpdateFailureReason, detail?: string) =>
  Effect.fail(new ServerUpdateFailed(detail === undefined ? { reason } : { reason, detail }));

const updateServer = Effect.fn("clientRuntime.serverUpdate.update")(function* (
  environmentId: EnvironmentId,
  version: string,
) {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const prepared = yield* reachServer(environmentId).pipe(Effect.catch(() => fail("unreachable")));
  const before = yield* fetchStatus(prepared).pipe(Effect.catch(() => fail("unreachable")));
  const answer = yield* executeAuthenticatedEnvironmentHttpRequest({
    prepared,
    group: "serverUpdate",
    url: (urls) => urls.update(),
    timeoutMs: REQUEST_TIMEOUT_MS,
    request: ({ client, headers }) =>
      client.update({ headers, payload: { version } }).pipe(
        Effect.map((accepted) => ({ accepted })),
        Effect.catchIf(isRefusal, (refusal) => Effect.succeed({ refused: refusal })),
      ),
  }).pipe(Effect.catch(() => fail("unreachable")));
  if ("refused" in answer) {
    const { refused } = answer;
    return yield* fail(refused.error, "message" in refused ? refused.message : undefined);
  }

  const finished = (status: ServerUpdateStatus) => {
    if (status.version === answer.accepted.to) return true;
    const last = status.lastUpdate;
    return last !== null && last.at !== before.lastUpdate?.at && !last.ok;
  };
  // The server stops while it restarts, so a failed poll only means it is not back yet.
  const done = yield* fetchStatus(prepared).pipe(
    Effect.option,
    Effect.repeat({
      schedule: Schedule.spaced(POLL_EVERY),
      until: (status) => Option.exists(status, finished),
    }),
    Effect.timeoutOption(RESTART_TIMEOUT),
    Effect.map(Option.flatten),
  );
  if (Option.isNone(done)) return yield* fail("timeout");
  if (done.value.version !== answer.accepted.to) {
    return yield* fail("failed", done.value.lastUpdate?.message);
  }
  yield* registry.setCompatibility(environmentId, null).pipe(Effect.ignore({ log: true }));
  yield* registry.retryNow(environmentId);
  return done.value.version;
});

export function createServerUpdateCommand<E>(
  runtime: Atom.AtomRuntime<
    | EnvironmentRegistry.EnvironmentRegistry
    | ConnectionResolver.ConnectionResolver
    | HttpClient.HttpClient,
    E
  >,
) {
  return createRuntimeCommand(runtime, {
    label: "environment-data:server:update-server",
    scheduler: createAtomCommandScheduler(),
    concurrency: {
      mode: "singleFlight",
      key: ({ environmentId }: { readonly environmentId: EnvironmentId }) => environmentId,
    },
    execute: (
      {
        environmentId,
        version,
      }: { readonly environmentId: EnvironmentId; readonly version: string },
      atomRegistry,
    ) => {
      const stateAtom = serverUpdateStateAtom(environmentId);
      return Effect.sync(() => atomRegistry.set(stateAtom, { status: "updating" })).pipe(
        Effect.andThen(updateServer(environmentId, version)),
        Effect.tap(() => Effect.sync(() => atomRegistry.set(stateAtom, { status: "idle" }))),
        Effect.tapError((error) =>
          Effect.sync(() =>
            atomRegistry.set(stateAtom, {
              status: "failed",
              reason: error.reason,
              ...(error.detail === undefined ? {} : { detail: error.detail }),
            }),
          ),
        ),
        Effect.onInterrupt(() =>
          Effect.sync(() => atomRegistry.set(stateAtom, { status: "idle" })),
        ),
      );
    },
  });
}
