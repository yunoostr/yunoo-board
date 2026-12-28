import { WorkflowRequestError, type WorkflowFilesReview } from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSettings from "../serverSettings.ts";
import * as WorkflowFilesConsent from "./WorkflowFilesConsent.ts";

/**
 * Records that a person lets this server run its workflow files, and that they stopped it. Only a
 * person may: nothing an agent can call imports this.
 */
export class WorkflowFilesConsentWrites extends Context.Service<
  WorkflowFilesConsentWrites,
  {
    /**
     * Allows the files the person was shown, named by the digest of their review. Files that
     * changed since are not allowed: the answer is them as they are now, for the person to read.
     */
    readonly allow: (digest: string) => Effect.Effect<WorkflowFilesReview, WorkflowRequestError>;
    /** No workflow file runs from here on, on an older version of the server either. */
    readonly stop: Effect.Effect<void, WorkflowRequestError>;
  }
>()("yunoo/workflows/WorkflowFilesConsentWrites") {}

const failed = (message: string) => (cause: unknown) =>
  Effect.logWarning(message, { cause }).pipe(
    Effect.andThen(Effect.fail(new WorkflowRequestError({ message }))),
  );

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* ServerSettings.ServerSettingsService;
  const consent = yield* WorkflowFilesConsent.WorkflowFilesConsent;
  const deciding = yield* Semaphore.make(1);

  const record = Effect.fnUntraced(function* (isAllowed: boolean) {
    const now = DateTime.formatIso(yield* DateTime.now);
    yield* sql`
      INSERT INTO workflow_files_consent (id, is_allowed, target, source, decided_at)
      VALUES (1, ${isAllowed ? 1 : 0}, ${consent.target}, 'person', ${now})
      ON CONFLICT (id) DO UPDATE SET
        is_allowed = excluded.is_allowed,
        target = excluded.target,
        source = excluded.source,
        decided_at = excluded.decided_at
    `;
    yield* consent.refresh;
  });

  return WorkflowFilesConsentWrites.of({
    allow: Effect.fn("WorkflowFilesConsentWrites.allow")(
      function* (digest: string) {
        const review = yield* consent.review;
        if (review.isAllowed || review.offBy !== null) return review;
        if (review.digest === null || review.digest !== digest) return review;
        yield* record(true).pipe(
          Effect.catch(failed("Your choice could not be saved, so no workflow runs. Try again.")),
        );
        return { ...review, isAllowed: yield* consent.isAllowed };
      },
      (effect) => deciding.withPermits(1)(effect),
    ),
    // The setting goes first: an older version goes by it, and must not run what was stopped. One
    // that cannot be written keeps nothing running here.
    stop: Effect.gen(function* () {
      const isOnBefore = yield* settings.getSettings.pipe(
        Effect.map((current) => current.workflowsEnabled),
        // It reads as off for an older version too.
        Effect.orElseSucceed(() => false),
      );
      const written = isOnBefore
        ? yield* settings.updateSettings({ workflowsEnabled: false }).pipe(
            Effect.asVoid,
            // Locked by an organization: that decides for an older version, and not here.
            Effect.catchIf(
              (error) => error.operation === "write-managed-setting",
              () => Effect.void,
            ),
            Effect.result,
          )
        : Result.void;
      yield* record(false).pipe(
        Effect.catch(failed("Workflows could not be stopped: your choice could not be saved.")),
      );
      if (Result.isFailure(written)) {
        return yield* failed(
          "Workflows are stopped, but the settings file could not be changed. An older version of Yunoo on this server would still run them.",
        )(written.failure);
      }
    }).pipe(deciding.withPermits(1), Effect.withSpan("WorkflowFilesConsentWrites.stop")),
  });
});

export const layer = Layer.effect(WorkflowFilesConsentWrites, make);
