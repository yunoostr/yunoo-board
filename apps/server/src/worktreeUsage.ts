import {
  type ServerSettings,
  type WorktreeUsage as Usage,
  worktreesFillDisk,
} from "@yunoo/contracts";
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
/**
 * One pass, measuring and previewing together, reads the disk this long at most. Nothing then reads
 * for as long as it took, and the next pass goes on from there.
 */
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

/** Without a size when the folder could not be read within a whole pass. */
interface Measured extends StorageCleanup.MeasuredFolder {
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
  let restsUntil = Number.NEGATIVE_INFINITY;
  let state: StorageCleanup.WorktreeCleanupState = { cleaning: false, kept: [], lastCleanup: null };
  let worktrees: ReadonlyArray<StorageCleanup.ThreadWorktree> = [];
  let listed: { readonly at: number; readonly failed: boolean } | null = null;
  let rules: ServerSettings | null = null;
  let preview: (StorageCleanup.MergedCleanupPreview & { readonly startedAt: number }) | null = null;
  /** The last preview that checked every worktree. */
  let previewed: StorageCleanup.MergedCleanupPreview["checked"] | null = null;
  let previewedAt = Number.NEGATIVE_INFINITY;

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
    const removable = worktrees.flatMap(({ key, activityAt }) => {
      const found = previewed?.get(key);
      const size = sizes.get(key);
      // Work done since the preview may keep its worktree, so it no longer counts.
      return found?.removable && found.activityAt === activityAt && size?.holdsRepository === false
        ? (size.bytes ?? [])
        : [];
    });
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
        previewed === null
          ? null
          : {
              count: removable.length,
              bytes: removable.reduce((total, bytes) => total + bytes, 0),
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

  /** Whether it read the disk. */
  const measurePass = Effect.fnUntraced(function* (deadline: number) {
    let read = false;
    // One at a time: measuring must never slow the agents down.
    for (const worktree of due(yield* Clock.currentTimeMillis)) {
      const left = deadline - (yield* Clock.currentTimeMillis);
      if (left <= 0 || state.cleaning) break;
      const size = yield* cleanup.measureFolder(worktree.folder).pipe(Effect.timeoutOption(left));
      // Cut short by the ones before it: it goes first next time.
      if (Option.isNone(size) && read) break;
      read = true;
      sizes.set(worktree.key, {
        ...Option.getOrElse(size, () => ({ bytes: null, holdsRepository: false })),
        activityAt: worktree.activityAt,
        measuredAt: yield* Clock.currentTimeMillis,
      });
      yield* publish;
    }
    return read;
  });

  /** What other rules would free says nothing about these. */
  const followRules = (settings: ServerSettings) =>
    Effect.suspend(() => {
      const same = rules !== null && StorageCleanup.sameCleanupRules(rules, settings);
      rules = settings;
      if (same || (preview === null && previewed === null)) return Effect.void;
      preview = null;
      previewed = null;
      previewedAt = Number.NEGATIVE_INFINITY;
      return publish;
    });

  const previewPass = Effect.fnUntraced(function* (deadline: number, wholePass: boolean) {
    const now = yield* Clock.currentTimeMillis;
    const settings = yield* settingsService.getSettings;
    yield* followRules(settings);
    if (now >= deadline || resolveWorktreeCleanup(settings, null).worktreeOnMerge) return;
    if (now - previewedAt < PREVIEW_AGAIN_MS) return;
    if (preview === null || now - preview.startedAt >= PREVIEW_AGAIN_MS) {
      const usage = yield* SubscriptionRef.get(usageRef);
      if (usage?.status !== "ready" || !worktreesFillDisk(usage)) return;
      preview = { startedAt: now, checked: new Map(), checking: null };
    }
    const current = preview;
    const checkedBefore = current.checked.size;
    const finished = yield* cleanup
      .previewMergedCleanup(current)
      .pipe(Effect.timeoutOption(deadline - now));
    // The rules changed meanwhile.
    if (preview !== current) return;
    if (Option.isNone(finished)) {
      // A whole pass was not enough for this one, and the others must get their turn.
      const stuck = current.checking;
      const moved = current.checked.size > checkedBefore;
      if (wholePass && !moved && stuck !== null && !current.checked.has(stuck))
        current.checked.set(stuck, { removable: false, activityAt: 0 });
      return;
    }
    if (!finished.value) return;
    preview = null;
    previewed = current.checked;
    previewedAt = current.startedAt;
    yield* publish;
  });

  const readDisk = Effect.fnUntraced(function* (request: "list" | "tick") {
    const startedAt = yield* Clock.currentTimeMillis;
    // Every client that connects asks, and so does every cleanup that ends: passes in a row would
    // keep the disk busy.
    if (startedAt < restsUntil || (request === "tick" && startedAt - passedAt < MINUTE_MS)) return;
    passedAt = startedAt;
    const deadline = startedAt + PASS_MS;
    const measured = yield* measurePass(deadline);
    yield* previewPass(deadline, !measured);
    const endedAt = yield* Clock.currentTimeMillis;
    restsUntil = endedAt + (endedAt - startedAt);
  });

  const worker = yield* makeDrainableWorker((request: "list" | "tick") =>
    Effect.gen(function* () {
      if (readers === 0) return;
      const now = yield* Clock.currentTimeMillis;
      if (request === "list" || listed === null || now - listed.at >= LIST_AGAIN_MS) yield* list;
      yield* readDisk(request);
    }),
  );

  const settingsChanges = yield* settingsService.subscribeChanges;
  yield* forkParked(Stream.runForEach(settingsChanges, followRules));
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
    worker.enqueue("tick").pipe(
      Effect.andThen(worker.drain),
      // As long as the longest rest.
      Effect.repeat(Schedule.spaced("30 seconds")),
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
