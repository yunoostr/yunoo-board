import { type WorktreeUsage as Usage, worktreesFillDisk } from "@yunoo/contracts";
import { makeDrainableWorker } from "@yunoo/shared/DrainableWorker";
import { resolveWorktreeCleanup } from "@yunoo/shared/projectSettings";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { forkParked } from "./serverActivation.ts";
import * as Settings from "./serverSettings.ts";
import * as StorageCleanup from "./storageCleanup.ts";

const MINUTE_MS = 60_000;
/** One pass reads the disk this long at most; the next one, a minute later, goes on from there. */
const PASS_MS = 30_000;
const LIST_AGAIN_MS = 10 * MINUTE_MS;
/** A thread at work changes its worktree all the time, so its size may lag by this much. */
const MEASURE_AGAIN_MS = 60 * MINUTE_MS;
const PREVIEW_AGAIN_MS = 24 * 60 * MINUTE_MS;

export class WorktreeUsage extends Context.Service<
  WorktreeUsage,
  {
    /** Measures only while someone reads this. */
    readonly changes: Stream.Stream<Usage>;
    /** Measures again what could not be measured. */
    readonly measure: Effect.Effect<void>;
    readonly drain: Effect.Effect<void>;
  }
>()("yunoo/worktreeUsage") {}

interface Measured {
  /** Null when the folder could not be read within a whole pass. */
  readonly bytes: number | null;
  readonly activityAt: number;
  readonly measuredAt: number;
}

const make = Effect.gen(function* () {
  const cleanup = yield* StorageCleanup.StorageCleanup;
  const settingsService = yield* Settings.ServerSettingsService;
  const usageRef = yield* SubscriptionRef.make<Usage | null>(null);
  const sizes = new Map<string, Measured>();
  let readers = 0;
  let passedAt = Number.NEGATIVE_INFINITY;
  let state: StorageCleanup.WorktreeCleanupState = { cleaning: false, kept: [], lastCleanup: null };
  let worktrees: ReadonlyArray<StorageCleanup.ThreadWorktree> = [];
  let listed: { readonly at: number; readonly failed: boolean } | null = null;
  let preview: {
    readonly at: number;
    readonly removable: ReadonlyArray<StorageCleanup.RemovableWorktree>;
  } | null = null;

  const due = (now: number) =>
    worktrees.filter((worktree) => {
      const size = sizes.get(worktree.key);
      return (
        size === undefined ||
        (size.activityAt !== worktree.activityAt &&
          !worktree.running &&
          now - size.measuredAt >= MEASURE_AGAIN_MS)
      );
    });
  const publish = Effect.suspend(() => {
    if (listed === null) return Effect.void;
    const measured = worktrees.flatMap(({ key }) => sizes.get(key)?.bytes ?? []);
    const pending = worktrees.some(({ key }) => !sizes.has(key));
    const current = new Map(worktrees.map((worktree) => [worktree.key, worktree]));
    // Work done since the preview may keep its worktree, so it no longer counts.
    const removable = preview?.removable.filter(
      ({ key, activityAt }) => current.get(key)?.activityAt === activityAt,
    );
    return SubscriptionRef.set(usageRef, {
      status:
        listed.failed || (worktrees.length > 0 && measured.length === 0 && !pending)
          ? "failed"
          : pending
            ? "measuring"
            : "ready",
      cleaning: state.cleaning,
      count: worktrees.length,
      measuredCount: measured.length,
      bytes: measured.reduce((total, bytes) => total + bytes, 0),
      reclaimable:
        removable === undefined
          ? null
          : {
              count: removable.length,
              bytes: removable.reduce((total, { bytes }) => total + bytes, 0),
            },
      kept: state.kept
        .filter(({ key }) => current.has(key))
        .map(({ key, ...worktree }) => ({ ...worktree, bytes: sizes.get(key)?.bytes ?? null })),
      lastCleanup: state.lastCleanup,
    });
  });

  const list = Effect.gen(function* () {
    const at = yield* Clock.currentTimeMillis;
    const found = yield* cleanup.listWorktrees.pipe(
      Effect.asSome,
      Effect.catchCause((cause) =>
        Effect.logWarning("could not list worktrees to measure", { cause }).pipe(
          Effect.as(Option.none()),
        ),
      ),
    );
    listed = { at, failed: Option.isNone(found) };
    if (Option.isSome(found)) {
      worktrees = found.value;
      const keys = new Set(worktrees.map(({ key }) => key));
      for (const key of sizes.keys()) if (!keys.has(key)) sizes.delete(key);
    }
    yield* publish;
  });

  const measurePass = Effect.gen(function* () {
    const startedAt = yield* Clock.currentTimeMillis;
    let first = true;
    // One at a time: measuring must never slow the agents down.
    for (const worktree of due(startedAt)) {
      const elapsed = (yield* Clock.currentTimeMillis) - startedAt;
      if (elapsed >= PASS_MS || state.cleaning) return;
      const size = yield* cleanup
        .measureFolder(worktree.folder)
        .pipe(Effect.timeoutOption(PASS_MS - elapsed));
      // Cut short by the ones before it: it goes first next time.
      if (Option.isNone(size) && !first) return;
      first = false;
      sizes.set(worktree.key, {
        bytes: Option.getOrNull(size),
        activityAt: worktree.activityAt,
        measuredAt: yield* Clock.currentTimeMillis,
      });
      yield* publish;
    }
  });

  const previewPass = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const settings = yield* settingsService.getSettings;
    if (resolveWorktreeCleanup(settings, null).worktreeOnMerge) {
      preview = null;
      return yield* publish;
    }
    if (preview !== null && now - preview.at < PREVIEW_AGAIN_MS) return;
    const usage = yield* SubscriptionRef.get(usageRef);
    if (usage?.status !== "ready" || !worktreesFillDisk(usage)) return;
    const removable = yield* cleanup.previewMergedCleanup;
    if (removable === null) return;
    preview = { at: now, removable };
    yield* publish;
  });

  const worker = yield* makeDrainableWorker((request: "list" | "tick") =>
    Effect.gen(function* () {
      if (readers === 0) return;
      const now = yield* Clock.currentTimeMillis;
      // Every client that connects asks, and passes in a row would keep the disk busy.
      if (request === "tick" && now - passedAt < MINUTE_MS) return;
      passedAt = now;
      if (request === "list" || listed === null || now - listed.at >= LIST_AGAIN_MS) yield* list;
      yield* measurePass;
      yield* previewPass;
    }),
  );

  yield* forkParked(
    Stream.runForEach(cleanup.worktreeStates, (next) =>
      Effect.suspend(() => {
        const finished = state.cleaning && !next.cleaning;
        state = next;
        return publish.pipe(Effect.andThen(finished ? worker.enqueue("list") : Effect.void));
      }),
    ),
  );
  yield* forkParked(
    worker
      .enqueue("tick")
      .pipe(
        Effect.andThen(worker.drain),
        Effect.repeat(Schedule.spaced("1 minute")),
        Effect.asVoid,
      ),
  );

  return WorktreeUsage.of({
    changes: Stream.unwrap(
      Effect.acquireRelease(
        Effect.sync(() => {
          readers++;
        }),
        () =>
          Effect.sync(() => {
            readers--;
          }),
      ).pipe(
        Effect.andThen(worker.enqueue("tick")),
        Effect.as(SubscriptionRef.changes(usageRef).pipe(Stream.filter((usage) => usage !== null))),
      ),
    ),
    measure: Effect.suspend(() => {
      for (const [key, { bytes }] of sizes) if (bytes === null) sizes.delete(key);
      return publish.pipe(Effect.andThen(worker.enqueue("list")));
    }),
    drain: worker.drain,
  });
});

export const layer = Layer.effect(WorktreeUsage, make);
