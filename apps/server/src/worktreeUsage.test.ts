import { describe, expect, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ThreadId,
  type ServerSettings,
  type WorktreeUsage as Usage,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { TestClock } from "effect/testing";

import * as Settings from "./serverSettings.ts";
import * as StorageCleanup from "./storageCleanup.ts";
import * as WorktreeUsage from "./worktreeUsage.ts";

const GB = 1024 ** 3;

const fixture = Effect.fnUntraced(function* (count: number, bytes = GB) {
  let settings: ServerSettings = DEFAULT_SERVER_SETTINGS;
  let worktrees = Array.from({ length: count }, (_, index): StorageCleanup.ThreadWorktree => ({
    key: `/w/${index}`,
    folder: `/w/${index}`,
    activityAt: 0,
    running: false,
  }));
  let lists = 0;
  let listFails = false;
  let previews = 0;
  /** Null while a cleanup that deletes is running. */
  let removable: ReadonlyArray<string> | null = [];
  let holdRepositories: ReadonlyArray<string> = [];
  let checkWorktree = (_key: string): Effect.Effect<boolean> => Effect.succeed(true);
  const changes = yield* Queue.unbounded<ServerSettings>();
  let measureFolder = (_folder: string): Effect.Effect<number | null> => Effect.succeed(bytes);
  const measured: string[] = [];
  const stateRef = yield* SubscriptionRef.make<StorageCleanup.WorktreeCleanupState>({
    cleaning: false,
    kept: [],
    lastCleanup: null,
  });
  const context = yield* Layer.build(WorktreeUsage.layer).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.mock(StorageCleanup.StorageCleanup)({
          worktreeStates: SubscriptionRef.changes(stateRef),
          listWorktrees: Effect.suspend(() => {
            lists++;
            return listFails
              ? Effect.fail(new Cause.UnknownError("no database"))
              : Effect.succeed(worktrees);
          }),
          measureFolder: (folder) =>
            Effect.suspend(() => {
              measured.push(folder);
              return measureFolder(folder).pipe(
                Effect.map((bytes) => ({
                  bytes,
                  holdsRepository: holdRepositories.includes(folder),
                })),
              );
            }),
          previewMergedCleanup: Effect.fnUntraced(function* (preview) {
            previews++;
            for (const { key, activityAt } of worktrees) {
              if (removable === null) return false;
              if (preview.checked.has(key)) continue;
              preview.checking = key;
              if (!(yield* checkWorktree(key))) return false;
              preview.checked.set(key, { removable: removable.includes(key), activityAt });
            }
            return true;
          }),
        }),
        Layer.mock(Settings.ServerSettingsService)({
          getSettings: Effect.sync(() => settings),
          subscribeChanges: Effect.succeed(Stream.fromQueue(changes)),
        }),
      ),
    ),
  );
  const service = Context.get(context, WorktreeUsage.WorktreeUsage);
  let latest: Usage | null = null;
  return {
    service,
    stateRef,
    measured,
    latest: () => latest,
    lists: () => lists,
    previews: () => previews,
    read: service.changes.pipe(
      Stream.runForEach((usage) =>
        Effect.sync(() => {
          latest = usage;
        }),
      ),
      Effect.forkChild({ startImmediately: true }),
    ),
    settle: service.drain.pipe(Effect.andThen(Effect.yieldNow), Effect.repeat({ times: 5 })),
    set: (next: {
      settings?: ServerSettings;
      worktrees?: typeof worktrees;
      listFails?: boolean;
      removable?: typeof removable;
      holdRepositories?: typeof holdRepositories;
      checkWorktree?: typeof checkWorktree;
      measureFolder?: typeof measureFolder;
    }) => {
      settings = next.settings ?? settings;
      worktrees = next.worktrees ?? worktrees;
      listFails = next.listFails ?? listFails;
      if (next.removable !== undefined) removable = next.removable;
      measureFolder = next.measureFolder ?? measureFolder;
      holdRepositories = next.holdRepositories ?? holdRepositories;
      checkWorktree = next.checkWorktree ?? checkWorktree;
    },
    changeSettings: (next: Partial<ServerSettings>) => {
      settings = { ...settings, ...next };
      return Queue.offer(changes, settings);
    },
    worktrees: () => worktrees,
  };
});

describe("worktree usage", () => {
  it.effect("reads the disk only while someone looks", () =>
    Effect.gen(function* () {
      const test = yield* fixture(3);
      yield* TestClock.adjust("1 hour");
      yield* test.settle;
      expect([test.lists(), test.measured]).toEqual([0, []]);
      const reader = yield* test.read;
      yield* test.settle;
      expect(test.latest()).toEqual({
        status: "ready",
        cleaning: false,
        count: 3,
        measuredCount: 3,
        bytes: 3 * GB,
        reclaimable: null,
        kept: [],
        lastCleanup: null,
      });
      expect(test.previews()).toBe(0);
      yield* Fiber.interrupt(reader);
      const lists = test.lists();
      yield* TestClock.adjust("1 hour");
      yield* test.settle;
      expect(test.lists()).toBe(lists);
    }).pipe(Effect.scoped),
  );

  it.effect("gives the count at once and measures one copy at a time, 30 seconds a pass", () =>
    Effect.gen(function* () {
      const test = yield* fixture(4);
      const sizes = yield* Queue.unbounded<number>();
      let active = 0;
      let most = 0;
      test.set({
        measureFolder: () =>
          Effect.suspend(() => {
            most = Math.max(most, ++active);
            return Queue.take(sizes);
          }).pipe(Effect.ensuring(Effect.sync(() => active--))),
      });
      yield* test.read;
      yield* Effect.yieldNow;
      yield* TestClock.adjust("12 seconds");
      expect(test.latest()).toMatchObject({ status: "measuring", count: 4, measuredCount: 0 });
      yield* Queue.offer(sizes, GB);
      yield* TestClock.adjust("12 seconds");
      yield* Queue.offer(sizes, GB);
      yield* TestClock.adjust("6 seconds");
      // The third was cut short and is not given up on.
      expect(test.latest()).toMatchObject({ status: "measuring", measuredCount: 2, bytes: 2 * GB });
      expect(active).toBe(0);
      yield* TestClock.adjust("40 seconds");
      yield* Queue.offerAll(sizes, [GB, GB]);
      yield* test.settle;
      expect(test.latest()).toMatchObject({ status: "ready", measuredCount: 4, bytes: 4 * GB });
      expect(most).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect("goes on without a copy it cannot measure, until asked to try again", () =>
    Effect.gen(function* () {
      const test = yield* fixture(2);
      test.set({
        measureFolder: (folder) => (folder === "/w/0" ? Effect.never : Effect.succeed(GB)),
      });
      yield* test.read;
      yield* TestClock.adjust("5 minutes");
      yield* test.settle;
      expect(test.latest()).toMatchObject({
        status: "ready",
        count: 2,
        measuredCount: 1,
        bytes: GB,
      });
      expect(test.measured.filter((folder) => folder === "/w/0")).toHaveLength(1);
      test.set({ measureFolder: () => Effect.succeed(GB) });
      yield* test.service.measure;
      yield* test.settle;
      expect(test.latest()).toMatchObject({ measuredCount: 2, bytes: 2 * GB });
    }).pipe(Effect.scoped),
  );

  it.effect("says when nothing could be read, and recovers", () =>
    Effect.gen(function* () {
      const test = yield* fixture(2);
      test.set({ measureFolder: () => Effect.succeed(null) });
      yield* test.read;
      yield* test.settle;
      expect(test.latest()).toMatchObject({ status: "failed", count: 2 });
      test.set({ measureFolder: () => Effect.succeed(GB), listFails: true });
      yield* test.service.measure;
      yield* test.settle;
      expect(test.latest()).toMatchObject({ status: "failed" });
      test.set({ listFails: false });
      yield* test.service.measure;
      yield* test.settle;
      expect(test.latest()).toMatchObject({ status: "ready", bytes: 2 * GB });
    }).pipe(Effect.scoped),
  );

  it.effect("measures a copy again only once its thread moved and stopped, at most hourly", () =>
    Effect.gen(function* () {
      const test = yield* fixture(2);
      yield* test.read;
      yield* test.settle;
      yield* TestClock.adjust("3 hours");
      yield* test.settle;
      expect(test.measured).toHaveLength(2);
      const [first, second] = test.worktrees();
      test.set({ worktrees: [{ ...first!, activityAt: 1, running: true }, second!] });
      yield* TestClock.adjust("3 hours");
      yield* test.settle;
      expect(test.measured).toHaveLength(2);
      test.set({ worktrees: [{ ...first!, activityAt: 2 }, second!] });
      yield* TestClock.adjust("11 minutes");
      yield* test.settle;
      test.set({ worktrees: [{ ...first!, activityAt: 3 }, second!] });
      yield* TestClock.adjust("20 minutes");
      yield* test.settle;
      expect(test.measured).toEqual(["/w/0", "/w/1", "/w/0"]);
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    [9, 2 * GB, 0],
    [10, 1, 1],
    [2, 10 * GB, 1],
    [2, 10 * GB - 1, 0],
  ] as const)("%s copies of %s bytes ask what cleanup would free %s time", ([count, bytes, asks]) =>
    Effect.gen(function* () {
      const test = yield* fixture(count, bytes);
      yield* test.read;
      yield* test.settle;
      expect(test.previews()).toBe(asks);
      // Once a day, whatever the clients do.
      yield* TestClock.adjust("23 hours");
      yield* test.settle;
      expect(test.previews()).toBe(asks);
      yield* TestClock.adjust("2 hours");
      yield* test.settle;
      expect(test.previews()).toBe(asks * 2);
    }).pipe(Effect.scoped),
  );

  it.effect("never promises a copy that is gone or was worked on since", () =>
    Effect.gen(function* () {
      const test = yield* fixture(12);
      test.set({
        removable: ["/w/0", "/w/1", "/w/2", "/w/3", "/w/4"],
        // Cleanup keeps the first of these two, and cannot check the second whole.
        holdRepositories: ["/w/3"],
        measureFolder: (folder) => Effect.succeed(folder === "/w/4" ? null : GB),
      });
      yield* test.read;
      yield* test.settle;
      expect(test.latest()?.reclaimable).toEqual({ count: 3, bytes: 3 * GB });
      const [, second, ...others] = test.worktrees();
      test.set({ worktrees: [{ ...second!, activityAt: 5 }, ...others] });
      yield* TestClock.adjust("11 minutes");
      yield* test.settle;
      expect(test.latest()?.reclaimable).toEqual({ count: 1, bytes: GB });
    }).pipe(Effect.scoped),
  );

  it.effect("asks nothing once cleanup is on, and asks again later when one was running", () =>
    Effect.gen(function* () {
      const test = yield* fixture(12);
      test.set({ removable: null });
      yield* test.read;
      yield* test.settle;
      expect([test.previews(), test.latest()?.reclaimable]).toEqual([1, null]);
      test.set({ removable: ["/w/0"] });
      yield* TestClock.adjust("1 minute");
      yield* test.settle;
      expect(test.latest()?.reclaimable).toEqual({ count: 1, bytes: GB });
      test.set({
        settings: {
          ...DEFAULT_SERVER_SETTINGS,
          storageCleanup: { ...DEFAULT_SERVER_SETTINGS.storageCleanup, worktreeOnMerge: true },
        },
      });
      yield* TestClock.adjust("2 days");
      yield* test.settle;
      expect([test.previews(), test.latest()?.reclaimable]).toEqual([2, null]);
    }).pipe(Effect.scoped),
  );

  it.effect("reads the disk half of the time at most, and still gets through 100 copies", () =>
    Effect.gen(function* () {
      const test = yield* fixture(100);
      const reads: Array<{ readonly from: number; readonly to: number }> = [];
      const checks: string[] = [];
      const reading = (seconds: number) =>
        Effect.gen(function* () {
          const from = yield* Clock.currentTimeMillis;
          return yield* Effect.never.pipe(
            Effect.timeoutOption(`${seconds} seconds`),
            Effect.ensuring(
              Effect.map(Clock.currentTimeMillis, (to) => {
                reads.push({ from, to });
              }),
            ),
          );
        });
      let cut = yield* Queue.unbounded<void>();
      test.set({
        removable: test.worktrees().map(({ key }) => key),
        measureFolder: () => reading(3).pipe(Effect.as(GB)),
        checkWorktree: (key) =>
          Effect.suspend(() => {
            checks.push(key);
            return Effect.raceFirst(
              reading(2).pipe(Effect.as(true)),
              Queue.take(cut).pipe(Effect.as(false)),
            );
          }),
      });
      yield* test.read;
      yield* Effect.yieldNow;
      let minutes = 0;
      while (test.latest()?.reclaimable == null && minutes < 60) {
        minutes++;
        yield* TestClock.adjust("55 seconds");
        if (minutes % 2 === 0) {
          // A thread was deleted: the cleanup that follows cuts the preview.
          const state = yield* SubscriptionRef.get(test.stateRef);
          yield* SubscriptionRef.set(test.stateRef, { ...state, cleaning: true });
          cut = yield* Queue.unbounded<void>();
          yield* Queue.offer(cut, undefined);
          yield* SubscriptionRef.set(test.stateRef, { ...state, cleaning: false });
        }
        yield* TestClock.adjust("5 seconds");
      }
      expect(test.latest()?.reclaimable).toEqual({ count: 100, bytes: 100 * GB });
      // 500 seconds of reading, 30 at a time and a minute apart, and what the cuts cost.
      expect(minutes).toBeLessThanOrEqual(30);
      expect(checks.length).toBeLessThan(100 + minutes);
      for (const { from } of reads) {
        const read = reads.reduce(
          (total, other) =>
            total + Math.max(0, Math.min(other.to, from + 60_000) - Math.max(other.from, from)),
          0,
        );
        expect(read).toBeLessThanOrEqual(30_000);
      }
    }).pipe(Effect.scoped),
  );

  it.effect("goes on without a copy it cannot check within a whole pass", () =>
    Effect.gen(function* () {
      const test = yield* fixture(12);
      test.set({
        removable: ["/w/0", "/w/1"],
        checkWorktree: (key) => (key === "/w/0" ? Effect.never : Effect.succeed(true)),
      });
      yield* test.read;
      yield* TestClock.adjust("5 minutes");
      yield* test.settle;
      expect(test.latest()?.reclaimable).toEqual({ count: 1, bytes: GB });
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    [
      "the server",
      { storageCleanup: { ...DEFAULT_SERVER_SETTINGS.storageCleanup, worktreeAfterDays: 30 } },
    ],
    [
      "a project",
      {
        projectSettingsOverrides: {
          [ProjectId.make("project-1")]: { worktreeCleanup: { mode: "off" } },
        },
      },
    ],
  ] as const)("forgets what cleanup would free once a rule of %s changes", ([, settings]) =>
    Effect.gen(function* () {
      const test = yield* fixture(12);
      test.set({ removable: ["/w/0", "/w/1"] });
      yield* test.read;
      yield* test.settle;
      expect(test.latest()?.reclaimable).toEqual({ count: 2, bytes: 2 * GB });
      yield* test.changeSettings({ defaultAutoPull: true });
      yield* test.settle;
      expect(test.latest()?.reclaimable).toEqual({ count: 2, bytes: 2 * GB });
      test.set({ removable: ["/w/0"] });
      yield* test.changeSettings(settings);
      yield* test.settle;
      expect(test.latest()?.reclaimable).toBeNull();
      yield* TestClock.adjust("1 minute");
      yield* test.settle;
      expect(test.latest()?.reclaimable).toEqual({ count: 1, bytes: GB });
    }).pipe(Effect.scoped),
  );

  it.effect("drops what it was checking when a rule changes", () =>
    Effect.gen(function* () {
      const test = yield* fixture(12);
      const go = yield* Queue.unbounded<boolean>();
      test.set({ removable: ["/w/0"], checkWorktree: () => Queue.take(go) });
      yield* test.read;
      yield* TestClock.adjust("1 second");
      yield* test.changeSettings({
        storageCleanup: { ...DEFAULT_SERVER_SETTINGS.storageCleanup, worktreeAfterDays: 30 },
      });
      yield* Effect.yieldNow;
      yield* Queue.offerAll(
        go,
        test.worktrees().map(() => true),
      );
      yield* test.settle;
      expect(test.latest()?.reclaimable).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("shows a running cleanup, then what it left and why", () =>
    Effect.gen(function* () {
      const test = yield* fixture(3);
      yield* test.read;
      yield* test.settle;
      const idle = { cleaning: false, kept: [], lastCleanup: null };
      yield* SubscriptionRef.set(test.stateRef, { ...idle, cleaning: true });
      yield* test.settle;
      expect(test.latest()).toMatchObject({ cleaning: true, count: 3 });
      test.set({ worktrees: test.worktrees().slice(0, 1) });
      const lastCleanup = { finishedAt: "2026-06-01T12:00:00.000Z", removed: 2, bytesFreed: GB };
      const kept = {
        threadId: ThreadId.make("thread-1"),
        threadTitle: "Thread",
        projectTitle: "Project",
        reason: "unsent-work" as const,
      };
      yield* SubscriptionRef.set(test.stateRef, {
        cleaning: false,
        lastCleanup,
        kept: [
          { ...kept, key: "/w/0" },
          { ...kept, key: "/w/gone" },
        ],
      });
      yield* test.settle;
      expect(test.latest()).toMatchObject({
        cleaning: false,
        count: 1,
        bytes: GB,
        lastCleanup,
        kept: [{ ...kept, bytes: GB }],
      });
      expect(test.latest()?.kept).toHaveLength(1);
    }).pipe(Effect.scoped),
  );
});
