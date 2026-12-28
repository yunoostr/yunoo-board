import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as MessageStorage from "effect/cluster/MessageStorage";
import * as ShardId from "effect/cluster/ShardId";
import * as Sharding from "effect/cluster/Sharding";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";

import * as cutOffRuns from "./cutOffRuns.ts";
import { isOutageCause } from "./storageWait.ts";
import * as WorkflowStore from "./WorkflowStore.ts";

/** Puts right one run whose messages cannot be read, for `error`. */
const recovered = Effect.fnUntraced(function* (error: Error) {
  const layer = Layer.mergeAll(
    Layer.mock(WorkflowStore.WorkflowStore)({
      changes: yield* PubSub.unbounded<string>(),
      everyRun: () =>
        Effect.succeed([{ run_id: "r1", engine_tag: "ship@1" } as WorkflowStore.RunRow]),
    }),
    Layer.mock(MessageStorage.MessageStorage)({ requestsForAddress: () => Effect.die(error) }),
    Layer.mock(Sharding.Sharding)({
      getShardId: () => ShardId.make("default", 1),
      hasShardId: () => true,
    }),
    NodeSqliteClient.layer({ filename: ":memory:" }),
  );
  return yield* Effect.gen(function* () {
    const { recover } = yield* cutOffRuns.make(
      yield* WorkflowStore.WorkflowStore,
      yield* MessageStorage.MessageStorage,
      yield* Sharding.Sharding,
    );
    return yield* Effect.exit(recover(() => true));
  }).pipe(Effect.provide(layer));
});

it.effect("an outage is not taken for runs that cannot be read: all of it is done again", () =>
  Effect.gen(function* () {
    const outage = yield* recovered(Object.assign(new Error("full"), { errcode: 13 }));
    assert.isTrue(Exit.isFailure(outage) && isOutageCause(outage.cause));
    assert.isTrue(Exit.isSuccess(yield* recovered(new Error("Unexpected token"))));
  }),
);
