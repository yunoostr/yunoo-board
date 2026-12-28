import { isManagedSettingPath, type WorkflowFilesReview } from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { AUTOMATION_PREFIX } from "../automations/Automations.ts";
import * as ServerConfig from "../config.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import { definitionTarget } from "./definitionTarget.ts";
import { readWorkflowFiles } from "./workflowFilesReview.ts";

/**
 * Whether a person lets this server run the code in its workflows folder. This side only reads.
 * Giving and withdrawing the consent is `WorkflowFilesConsentWrites`, which only the client RPC
 * that a person's session calls may import (yunoo/no-workflow-files-consent-writes).
 *
 * The consent is of a folder, not of its files as they were: one added or changed later runs too.
 */
export class WorkflowFilesConsent extends Context.Service<
  WorkflowFilesConsent,
  {
    readonly isAllowed: Effect.Effect<boolean>;
    /** Whether it is allowed now, and then each change of it. */
    readonly changes: Stream.Stream<boolean>;
    /** What a person reads before they decide. Runs none of it. */
    readonly review: Effect.Effect<WorkflowFilesReview>;
    /** The folder, or the one file, the consent is about. */
    readonly target: string;
    /** Reads the decision again, once the write side recorded one. */
    readonly refresh: Effect.Effect<void>;
  }
>()("yunoo/workflows/WorkflowFilesConsent") {
  /** A server whose workflow files are allowed, or not, for good. */
  static readonly layerTest = (isAllowed: boolean) =>
    Layer.succeed(WorkflowFilesConsent, {
      isAllowed: Effect.succeed(isAllowed),
      changes: Stream.make(isAllowed),
      review: Effect.die(new Error("No workflow files to review in this test.")),
      target: "/workflows",
      refresh: Effect.void,
    });
}

const Decision = Schema.Struct({
  isAllowed: Schema.BooleanFromBit,
  target: Schema.String,
  source: Schema.Literals(["setting", "person"]),
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* ServerSettings.ServerSettingsService;
  const path = yield* Path.Path;
  const target = path.resolve(yield* definitionTarget);
  const files = yield* Effect.context<
    | Digest.Digest
    | FileSystem.FileSystem
    | ManagedPolicy.ManagedPolicy
    | Path.Path
    | ServerConfig.ServerConfig
  >();
  const state = yield* SubscriptionRef.make(false);
  const settling = yield* Semaphore.make(1);

  const decided = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Decision,
    execute: () => sql`
      SELECT is_allowed AS "isAllowed", target, source FROM workflow_files_consent WHERE id = 1
    `,
  })(undefined);

  /** The setting of before as the file on disk says it, or none when the file cannot tell. */
  const settingOfBefore = Effect.gen(function* () {
    const failure = yield* ServerSettings.readServerSettingsFileFailure;
    if (Option.isSome(failure)) return Option.none<boolean>();
    return Option.some((yield* settings.getSettings).workflowsEnabled);
  }).pipe(
    Effect.provideContext(files),
    Effect.orElseSucceed(() => Option.none<boolean>()),
  );

  /** The organization that locks workflows off, whatever a person decided. */
  const offBy = settings.getSettings.pipe(
    Effect.map((current) => current.workflowsEnabled),
    Effect.orElseSucceed(() => false),
    Effect.map((isOn) =>
      !isOn && isManagedSettingPath(settings.managedPolicy, "workflowsEnabled")
        ? (settings.managedPolicy?.organization ?? null)
        : null,
    ),
  );

  // The setting is taken over once, by the row it leaves whatever it said. From then on it can
  // only end what it began: an older version turned it off, so nothing runs here again unasked.
  // Written only when the row is missing or has to change: a busy database stops nothing that runs.
  const settle = Effect.gen(function* () {
    const setting = yield* settingOfBefore;
    let decision = yield* decided;
    if (Option.isSome(setting)) {
      const now = DateTime.formatIso(yield* DateTime.now);
      if (Option.isNone(decision)) {
        yield* sql`
          INSERT INTO workflow_files_consent (id, is_allowed, target, source, decided_at)
          VALUES (1, ${setting.value ? 1 : 0}, ${target}, 'setting', ${now})
          ON CONFLICT (id) DO NOTHING
        `;
        decision = yield* decided;
      }
      if (
        !setting.value &&
        Option.isSome(decision) &&
        decision.value.source === "setting" &&
        decision.value.isAllowed
      ) {
        yield* sql`
          UPDATE workflow_files_consent SET is_allowed = 0, decided_at = ${now}
          WHERE id = 1 AND source = 'setting' AND is_allowed = 1
        `;
        decision = yield* decided;
      }
    }
    return (
      Option.isSome(decision) &&
      decision.value.isAllowed &&
      decision.value.target === target &&
      (yield* offBy) === null
    );
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("Whether workflow files may run could not be read; none runs", {
        cause,
      }).pipe(Effect.as(false)),
    ),
    Effect.flatMap((isAllowed) =>
      Effect.flatMap(SubscriptionRef.get(state), (was) =>
        was === isAllowed ? Effect.void : SubscriptionRef.set(state, isAllowed),
      ),
    ),
    settling.withPermits(1),
    Effect.withSpan("WorkflowFilesConsent.settle"),
  );

  // Followed before the first look, so a change in between is not missed.
  const settingsChanges = yield* settings.subscribeChanges;
  yield* settle;
  yield* settingsChanges.pipe(
    Stream.runForEach(() => settle),
    Effect.forkScoped,
  );

  const unfinishedRuns = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ count: Schema.Number }),
    execute: () => sql`
      SELECT COUNT(*) AS count FROM workflow_runs
      WHERE ended_at IS NULL AND substr(workflow, 1, ${AUTOMATION_PREFIX.length}) != ${AUTOMATION_PREFIX}
    `,
  })(undefined).pipe(
    Effect.map(({ count }) => count),
    Effect.orElseSucceed(() => null),
  );

  return WorkflowFilesConsent.of({
    isAllowed: SubscriptionRef.get(state),
    changes: SubscriptionRef.changes(state),
    review: Effect.gen(function* () {
      const onDisk = yield* readWorkflowFiles(target);
      return {
        ...onDisk,
        isAllowed: yield* SubscriptionRef.get(state),
        offBy: yield* offBy,
        unfinishedRuns: yield* unfinishedRuns,
      };
    }).pipe(Effect.provideContext(files), Effect.withSpan("WorkflowFilesConsent.review")),
    target,
    refresh: settle,
  });
});

export const layer = Layer.effect(WorkflowFilesConsent, make);
