import { EnvironmentId, ThreadId } from "@yunoo/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";

import { PrimaryConnectionTarget, type PreparedConnection } from "../connection/model.ts";
import * as RpcHttp from "../rpc/http.ts";
import { fetchEnvironmentThreadHistoryPage } from "./threadHistoryHttp.ts";

const TARGET = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("environment-history"),
  label: "History",
  httpBaseUrl: "https://environment.example.test",
  wsBaseUrl: "wss://environment.example.test",
});
const PREPARED: PreparedConnection = {
  environmentId: TARGET.environmentId,
  label: TARGET.label,
  httpBaseUrl: TARGET.httpBaseUrl,
  socketUrl: TARGET.wsBaseUrl,
  httpAuthorization: null,
  target: TARGET,
};

it.effect("waits for an older history page that takes longer than a few seconds to arrive", () =>
  Effect.gen(function* () {
    const requests = yield* Queue.unbounded<void>();
    const answer = Promise.withResolvers<Response>();
    const load = yield* fetchEnvironmentThreadHistoryPage({
      prepared: PREPARED,
      threadId: ThreadId.make("thread-history"),
      cursor: "older-page",
    }).pipe(
      Effect.provide(
        RpcHttp.layerRemoteHttpClient((() => {
          Queue.offerUnsafe(requests, undefined);
          return answer.promise;
        }) satisfies typeof fetch),
      ),
      Effect.forkChild({ startImmediately: true }),
    );

    yield* Queue.take(requests);
    yield* TestClock.adjust("20 seconds");
    answer.resolve(
      Response.json({ snapshotSequence: 7, items: [], nextCursor: null, hasMoreHistory: false }),
    );

    expect(yield* Fiber.join(load)).toMatchObject({ snapshotSequence: 7, items: [] });
    expect(Queue.sizeUnsafe(requests)).toBe(0);
  }),
);
