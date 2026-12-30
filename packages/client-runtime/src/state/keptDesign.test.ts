import { expect, it } from "@effect/vitest";
import {
  type DesignElement,
  DesignElementId,
  type DesignEvent,
  type DesignTarget,
  EnvironmentId,
  ProjectId,
  WS_METHODS,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { vi } from "vite-plus/test";

import { setEnvironmentAccessEnded } from "../connection/endedAccess.ts";
import {
  AVAILABLE_CONNECTION_STATE,
  type PreparedConnection,
  PrimaryConnectionTarget,
} from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type { RpcSession } from "../rpc/session.ts";
import { createDesignEnvironmentAtoms } from "./design.ts";
import { EnvironmentQueryStore } from "./queryPersistence.ts";

const ONE = EnvironmentId.make("one");
const target: DesignTarget = { type: "project", projectId: ProjectId.make("tides") };
const element = (id: string): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: null,
  order: "a0",
  type: "page",
  version: 1,
  props: { name: id },
});

/** One launch of the app; `rows` is the device. */
const launch = Effect.fn("KeptDesignTest.launch")(function* (rows: Map<string, string>) {
  const events = yield* Queue.unbounded<DesignEvent>();
  const session = {
    client: { [WS_METHODS.designSubscribe]: () => Stream.fromQueue(events) },
  } as unknown as RpcSession;
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: new PrimaryConnectionTarget({
      environmentId: ONE,
      label: "One",
      httpBaseUrl: "http://one.test",
      wsBaseUrl: "ws://one.test",
    }),
    state: yield* SubscriptionRef.make({ ...AVAILABLE_CONNECTION_STATE, desired: true }),
    session: yield* SubscriptionRef.make(Option.some(session)),
    prepared: yield* SubscriptionRef.make(Option.none<PreparedConnection>()),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  });
  const environments = {
    followStream: <A, E, R>(_: EnvironmentId, stream: Stream.Stream<A, E, R>) =>
      Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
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
  const design = createDesignEnvironmentAtoms(runtime, { keepOnDevice: true });
  const registry = yield* Effect.acquireRelease(Effect.sync(AtomRegistry.make), (made) =>
    Effect.sync(() => made.dispose()),
  );
  const kept = design.kept({ environmentId: ONE, target });
  registry.mount(kept);
  const live = design.file({ environmentId: ONE, input: { target } });
  return {
    events,
    /** Opens the design, as its screen does. */
    follow: () => registry.mount(live),
    live: () => AsyncResult.getOrElse(registry.get(live), () => null),
    kept: () => AsyncResult.getOrElse(registry.get(kept), () => null),
    until: (check: () => void) => Effect.promise(() => vi.waitFor(check)),
  };
});

it.live("gives back the last design seen, and nothing once the access has ended", () =>
  Effect.gen(function* () {
    const rows = new Map<string, string>();
    const first = yield* launch(rows);
    expect(first.kept()).toBeNull();
    first.follow();
    yield* Queue.offer(first.events, {
      type: "snapshot",
      format: 3,
      revision: 7,
      elements: [element("page"), element("other")],
      first: true,
      last: true,
      batches: ["batch"],
    });
    yield* first.until(() => expect(rows.size).toBe(1));

    // The next launch has it before the server says anything.
    const next = yield* launch(rows);
    yield* next.until(() => expect(next.kept()?.revision).toBe(7));
    expect(next.kept()).toEqual({
      format: 3,
      revision: 7,
      elements: new Map([
        ["page", element("page")],
        ["other", element("other")],
      ]),
      batches: ["batch"],
    });
    expect(first.live()?.revision).toBe(7);
    setEnvironmentAccessEnded(ONE, true);
    yield* next.until(() => expect(next.kept()).toBeNull());
    // Nor does the screen that has it open go on showing it.
    yield* first.until(() => expect(first.live()).toBeNull());
  }).pipe(Effect.ensuring(Effect.sync(() => setEnvironmentAccessEnded(ONE, false)))),
);
