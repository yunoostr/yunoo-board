import { WORKFLOW_RUN_CUT_OFF } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as EntityAddress from "effect/cluster/EntityAddress";
import * as EntityId from "effect/cluster/EntityId";
import * as EntityType from "effect/cluster/EntityType";
import * as MessageStorage from "effect/cluster/MessageStorage";
import type * as Sharding from "effect/cluster/Sharding";
import * as Snowflake from "effect/cluster/Snowflake";
import * as SqlClient from "effect/sql/SqlClient";

import { isOutageCause } from "./storageWait.ts";
import type * as WorkflowStore from "./WorkflowStore.ts";

/**
 * Runs that an engine before this one ended for good, as it did not know their version: a minute
 * after it started, it answered what was sent to them with this defect. The run's own rows still
 * say that it goes on. Every version with a run is known now, so no other run is cut off.
 */
const defectFor = (entityType: string) => `Entity type '${entityType}' not registered`;
/** Whether an error is that defect, of whatever type. */
export const isUnregistered = (error: unknown) =>
  error instanceof Error && /^Entity type 'Workflow\/.*' not registered$/s.test(error.message);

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
const HEARD_LOOK_EVERY = "25 millis";
const HEARD_LOOKS = 80;
const isNamed = Schema.is(Schema.Struct({ name: Schema.String }));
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
      /** Of what wakes the run, or of a step. */
      readonly name: string | null;
      readonly request: Snowflake.Snowflake;
      readonly reply: Snowflake.Snowflake;
    }> = [];
    for (const tag of TAGS) {
      for (const { requestId, payload } of yield* messages.requestsForAddress({ address, tag })) {
        const request = Snowflake.Snowflake(requestId);
        const reply = (yield* messages.repliesForUnfiltered([request])).at(-1);
        if (reply?._tag !== "WithExit" || !isDefect(reply.exit)) continue;
        if (reply.exit.cause[0].defect.message !== defectFor(entityType)) continue;
        found.push({
          tag,
          name: isNamed(payload) ? payload.name : null,
          request,
          reply: Snowflake.Snowflake(reply.id),
        });
      }
    }
    return found;
  });

  /**
   * Has the engine read again what it cut off: the run goes on where it was. One that had failed
   * does not for what wakes it alone, so it is resumed once that is heard: heard after, a wake
   * would stop the steps it is on.
   */
  const takeBack = Effect.fn("cutOffRuns.takeBack")(function* (
    runId: string,
    engineTag: string,
    held?: { readonly isFailed: Effect.Effect<boolean>; readonly resume: Effect.Effect<void> },
  ) {
    const { found, isFailed } = yield* sql.withTransaction(
      Effect.gen(function* () {
        const found = yield* cutOff(runId, engineTag);
        const isRunCut = found.length === 0 || found.some(({ tag }) => tag === "run");
        // Asked before the engine reads again: it may fail anew, and is not resumed for that.
        const isFailed = held !== undefined && !isRunCut && (yield* held.isFailed);
        for (const { request, reply } of found) {
          yield* messages.clearReplies(request, { expectedReplyId: reply });
        }
        return { found, isFailed };
      }),
    );
    if (found.length === 0) return false;
    yield* sharding.pollStorage;
    if (held === undefined || !isFailed) return true;
    yield* Effect.forEach(found, ({ request }) => messages.repliesForUnfiltered([request])).pipe(
      Effect.repeat({
        until: (replies) => replies.every((each) => each.at(-1)?._tag === "WithExit"),
        schedule: Schedule.spaced(HEARD_LOOK_EVERY),
        times: HEARD_LOOKS,
      }),
    );
    yield* held.resume;
    return true;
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
   * One that cannot be read is left as it is, and those after it are still put right. An outage ends
   * it, to be done again.
   */
  const recover = Effect.fn("cutOffRuns.recover")(function* (
    isKnown: (engineTag: string) => boolean,
  ) {
    let resumed = 0;
    let left = 0;
    let unread = 0;
    for (const status of ["waiting", "running"] as const) {
      for (const run of yield* store.everyRun(status)) {
        if (!isKnown(run.engine_tag)) continue;
        const outcome = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const found = yield* cutOff(run.run_id, run.engine_tag);
              // Asleep and sound, a run is woken by what it waits for: only that can be missing.
              const claimed = yield* store.waitsClaimed(run.run_id);
              // The end of a sleep comes once: cut off, its step sleeps for good.
              const asleep = new Set(
                (yield* store.steps(run.run_id))
                  .filter((step) => step.status === "running")
                  .flatMap(({ name }) => [
                    `DurableClock/sleep/${name}`,
                    `DurableClock/again/${name}`,
                  ]),
              );
              const isStuck = found.some(
                ({ tag, name }) =>
                  tag === "run" ||
                  (tag === "deferred" &&
                    (claimed.length > 0 || (name !== null && asleep.has(name)))),
              );
              if (!isStuck) return "sound" as const;
              if (found.every(({ tag }) => tag === "run") && (yield* onlyAsks(run))) {
                yield* takeBack(run.run_id, run.engine_tag);
                return "resumed" as const;
              }
              yield* store.runPaused(run.run_id, WORKFLOW_RUN_CUT_OFF, true);
              return "left" as const;
            }),
          )
          .pipe(
            Effect.catchCauseIf(
              (cause) => !Cause.hasInterruptsOnly(cause) && !isOutageCause(cause),
              () => Effect.succeed("unread" as const),
            ),
          );
        if (outcome === "resumed") resumed++;
        if (outcome === "left") left++;
        if (outcome === "unread") unread++;
      }
    }
    if (resumed + left + unread > 0) {
      const log = unread > 0 ? Effect.logWarning : Effect.logInfo;
      yield* log("Workflow runs cut off as their version was unknown", {
        resumed,
        left,
        unread,
      });
    }
  });

  return { recover, takeBack };
});
