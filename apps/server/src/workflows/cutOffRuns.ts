import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as EntityAddress from "effect/cluster/EntityAddress";
import * as EntityId from "effect/cluster/EntityId";
import * as EntityType from "effect/cluster/EntityType";
import * as MessageStorage from "effect/cluster/MessageStorage";
import type * as Sharding from "effect/cluster/Sharding";
import * as Snowflake from "effect/cluster/Snowflake";
import * as SqlClient from "effect/sql/SqlClient";

import type * as WorkflowStore from "./WorkflowStore.ts";

/**
 * Runs that an engine before this one ended for good, as it did not know their version: a minute
 * after it started, it answered what was sent to them with this defect. The run's own rows still
 * say that it goes on. Every version with a run is known now, so no other run is cut off.
 */
const defectFor = (entityType: string) => `Entity type '${entityType}' not registered`;
export const CUT_OFF =
  "Yunoo could not load the version of this workflow for a while, and this run was cut off. It does not go on by itself: resume it where it was, or stop it.";

const isDefect = Schema.is(
  Schema.Struct({
    _tag: Schema.tag("Failure"),
    cause: Schema.Tuple([
      Schema.Struct({
        _tag: Schema.tag("Die"),
        defect: Schema.Struct({ message: Schema.String }),
      }),
    ]),
  }),
);
/** All that is sent to a run: its start, its steps, what wakes it. */
const TAGS = ["run", "activity", "deferred", "resume"] as const;

export const make = Effect.fn("cutOffRuns.make")(function* (
  store: WorkflowStore.WorkflowStore["Service"],
  messages: MessageStorage.MessageStorage["Service"],
  sharding: Sharding.Sharding["Service"],
) {
  const sql = yield* SqlClient.SqlClient;

  /** What was sent to the run and answered with that defect, and nothing else. */
  const cutOff = Effect.fnUntraced(function* (runId: string, engineTag: string) {
    const entityId = EntityId.make(runId);
    const entityType = `Workflow/${engineTag}`;
    const address = EntityAddress.make({
      entityId,
      entityType: EntityType.make(entityType),
      shardId: sharding.getShardId(entityId, "default"),
    });
    const found: Array<{
      readonly tag: (typeof TAGS)[number];
      readonly request: Snowflake.Snowflake;
      readonly reply: Snowflake.Snowflake;
    }> = [];
    for (const tag of TAGS) {
      for (const { requestId } of yield* messages.requestsForAddress({ address, tag })) {
        const request = Snowflake.Snowflake(requestId);
        const reply = (yield* messages.repliesForUnfiltered([request])).at(-1);
        if (reply?._tag !== "WithExit" || !isDefect(reply.exit)) continue;
        if (reply.exit.cause[0].defect.message !== defectFor(entityType)) continue;
        found.push({ tag, request, reply: Snowflake.Snowflake(reply.id) });
      }
    }
    return found;
  });

  /** Has the engine read again what it cut off: the run goes on where it was. */
  const takeBack = Effect.fn("cutOffRuns.takeBack")(function* (runId: string, engineTag: string) {
    const taken = yield* sql.withTransaction(
      Effect.gen(function* () {
        const found = yield* cutOff(runId, engineTag);
        for (const { request, reply } of found) {
          yield* messages.clearReplies(request, { expectedReplyId: reply });
        }
        return found.length > 0;
      }),
    );
    if (taken) yield* sharding.pollStorage;
    return taken;
  }, Effect.orDie);

  /** It only waits for an answer that can still be given: going on, it asks again and does nothing. */
  const onlyAsks = Effect.fnUntraced(function* (run: WorkflowStore.RunRow) {
    if (run.status !== "waiting") return false;
    const now = DateTime.formatIso(yield* DateTime.now);
    const waits = yield* sql<{ name: string; isOpen: number | bigint }>`
      SELECT name, request_json IS NOT NULL AND signalled_at IS NULL
        AND (deadline IS NULL OR deadline > ${now}) AS isOpen
      FROM workflow_waits WHERE run_id = ${run.run_id}
    `;
    const asked = new Set(waits.map((wait) => wait.name));
    const steps = yield* store.steps(run.run_id);
    return (
      waits.length > 0 &&
      waits.every((wait) => Number(wait.isOpen) === 1) &&
      steps.every((step) => step.status !== "running" || asked.has(step.name))
    );
  });

  /**
   * Puts right the runs cut off before, once their version is known: those that only ask go on
   * asking, and the others are paused, for a person to resume or stop. Done again, it finds none.
   */
  const recover = Effect.fn("cutOffRuns.recover")(function* (
    isKnown: (engineTag: string) => boolean,
  ) {
    let resumed = 0;
    let left = 0;
    for (const status of ["waiting", "running"] as const) {
      for (const run of yield* store.everyRun(status)) {
        if (!isKnown(run.engine_tag)) continue;
        const outcome = yield* sql.withTransaction(
          Effect.gen(function* () {
            const found = yield* cutOff(run.run_id, run.engine_tag);
            // Asleep and sound, a run is woken by what it waits for: only that can be missing.
            const claimed = yield* store.waitsClaimed(run.run_id);
            const isStuck = found.some(
              ({ tag }) => tag === "run" || (tag === "deferred" && claimed.length > 0),
            );
            if (!isStuck) return "sound" as const;
            if (found.every(({ tag }) => tag === "run") && (yield* onlyAsks(run))) {
              yield* takeBack(run.run_id, run.engine_tag);
              return "resumed" as const;
            }
            yield* store.runPaused(run.run_id, CUT_OFF, true);
            return "left" as const;
          }),
        );
        if (outcome === "resumed") resumed++;
        if (outcome === "left") left++;
      }
    }
    if (resumed + left > 0) {
      yield* Effect.logInfo("Workflow runs cut off as their version was unknown", {
        resumed,
        left,
      });
    }
  });

  return { recover, takeBack };
});
