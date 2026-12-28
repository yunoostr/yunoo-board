// A computer whose scheduled tasks were left by an earlier Yunoo, and the servers that start on it.
import type { ManagedPolicyDocument } from "@yunoo/contracts";
import * as NodeSqliteClient from "@yunoo/shared/nodeSqliteClient";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import { TestClock } from "effect/testing";

import type * as AutomationRuns from "../../automations/AutomationRuns.ts";
import type * as Automations from "../../automations/Automations.ts";
import { type OldTask, oldTask } from "../../automations/testing/oldTasks.ts";
import type * as ThreadLaunchService from "../../orchestration-v2/ThreadLaunchService.ts";
import type * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { runMigrations } from "../../persistence/Migrations.ts";
import type * as ScheduledTaskService from "../ScheduledTaskService.ts";
import { type EngineAway, taskServerLayer } from "./taskServer.ts";

/** Where a server is with a message: not sent, in the thread it opens, or sent and answered. */
export type Moment = "before" | "opened" | "after";
export type AtSend = (moment: Moment) => Effect.Effect<void>;
type Threads =
  | ThreadLaunchService.ThreadLaunchService
  | ThreadManagementService.ThreadManagementService;
type Services =
  | ScheduledTaskService.ScheduledTaskService
  | Automations.Automations
  | AutomationRuns.AutomationRuns
  | Threads
  | SqlClient.SqlClient
  | Scope.Scope;

/** A database on disk, left there by an earlier Yunoo, and servers that start on it. */
export const taskMachine = Effect.fnUntraced(function* <E>(
  tasks: ReadonlyArray<OldTask>,
  /** The services of threads, on the database of the server that starts. */
  threads: (
    atSend: AtSend,
    database: Layer.Layer<SqlClient.SqlClient, SqlError>,
  ) => Layer.Layer<Threads, E, SqlClient.SqlClient>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-switchover-" });
  let file = path.join(directory, "0.sqlite");
  let copies = 0;
  const database = () => NodeSqliteClient.layer({ filename: file });
  yield* Effect.gen(function* () {
    yield* runMigrations();
    yield* Effect.forEach(tasks, oldTask, { discard: true });
  }).pipe(Effect.provide(database()));
  return {
    /** What `use` finds on a server that is up, whose clock runs until it is down. */
    boot: <A, E>(
      use: Effect.Effect<A, E, Services>,
      {
        atSend = () => Effect.void,
        isLabsOn = false,
        isEngineAway = () => false,
        policy,
      }: {
        atSend?: AtSend;
        isLabsOn?: boolean;
        isEngineAway?: EngineAway;
        policy?: ManagedPolicyDocument;
      } = {},
    ) =>
      Effect.gen(function* () {
        const layerDatabase = database();
        const isUp = yield* Deferred.make<void>();
        const served = Effect.provide(
          Effect.scoped(Effect.andThen(Deferred.succeed(isUp, undefined), use)),
          taskServerLayer({ automationsEnabled: isLabsOn }, isEngineAway, policy).pipe(
            Layer.provideMerge(threads(atSend, layerDatabase)),
            Layer.provideMerge(layerDatabase),
          ),
          { local: true },
        );
        // From when it is up: a slow start would else take long enough to miss a time.
        const clock = Effect.andThen(
          Deferred.await(isUp),
          Effect.forever(TestClock.adjust("1 second")),
        );
        return yield* Effect.raceFirst(served, clock);
      }).pipe(
        Effect.raceFirst(
          TestClock.withLive(Effect.sleep("60 seconds")).pipe(
            Effect.andThen(Effect.die(new Error("What it waits for never came."))),
          ),
        ),
      ),
    /** The power goes: the next server finds the database as it is at this very moment. */
    cutPower: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const next = path.join(directory, `${++copies}.sqlite`);
      yield* sql`VACUUM INTO ${next}`.pipe(Effect.orDie);
      file = next;
    }),
    onDisk: <A, E>(read: Effect.Effect<A, E, SqlClient.SqlClient>) =>
      Effect.suspend(() => Effect.provide(read, database(), { local: true })),
  };
});

/** Reads until what it reads is `ready`. */
export const until = <A, E, R>(read: Effect.Effect<A, E, R>, ready: (value: A) => boolean) =>
  read.pipe(Effect.repeat({ until: ready }));
