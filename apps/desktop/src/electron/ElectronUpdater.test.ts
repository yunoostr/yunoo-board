import * as NodeEvents from "node:events";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vite-plus/test";

vi.mock("electron", () => ({ autoUpdater: undefined }));

// The feed always offers `version`. Like Squirrel.Mac when it already holds that zip, the
// download that autoDownload starts never settles. With `squirrelFetches` off, Squirrel.Mac never
// fetches a downloaded zip either, and like AppUpdater.downloadUpdate, a later call gets the same
// pending download back without a new update-downloaded.
const feed = vi.hoisted(() => ({
  version: "0.3.1",
  squirrelFetches: true,
  checksWithAutoDownload: [] as boolean[],
}));
const fakeUpdater = await vi.hoisted(async () => {
  const { EventEmitter } = await import("node:events");
  const updater = Object.assign(new EventEmitter(), {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    downloads: [] as string[],
    inFlight: null as Promise<string[]> | null,
    checkForUpdates: async () => {
      feed.checksWithAutoDownload.push(updater.autoDownload);
      return {
        isUpdateAvailable: true,
        updateInfo: { version: feed.version, releaseNotes: null },
        downloadPromise: updater.autoDownload ? new Promise<never>(() => undefined) : null,
      };
    },
    downloadUpdate: () => {
      updater.downloads.push(feed.version);
      if (updater.inFlight !== null) return updater.inFlight;
      updater.emit("update-downloaded", { version: feed.version });
      const fetched = feed.squirrelFetches
        ? Promise.resolve([])
        : new Promise<string[]>(() => undefined);
      updater.inFlight = fetched.finally(() => {
        updater.inFlight = null;
      });
      return updater.inFlight;
    },
  });
  return updater;
});
vi.mock("electron-updater", async (importOriginal) => {
  const actual = await importOriginal<typeof import("electron-updater")>();
  return { MacUpdater: actual.MacUpdater, autoUpdater: fakeUpdater };
});

import { MacUpdater } from "electron-updater";

import { awaitSquirrel, make, SQUIRREL_ANSWER_TIMEOUT, watchSquirrel } from "./ElectronUpdater.ts";

const FEED = "https://github.com/yunoostr/yunoo-board/releases/download/v0.3.1/";

class MacArch extends MacUpdater {
  static pick(isArm64Mac: boolean) {
    const files = ["yunoo-0.3.1-x64.zip", "yunoo-0.3.1-arm64.zip"].map((name) => ({
      url: new URL(name, FEED),
      info: { url: name, sha512: "", size: 1 },
    }));
    return super.filterFilesForArch(files, isArm64Mac).map((file) => file.info.url);
  }
}

// electron-updater counts an x64 app under Rosetta as an arm64 Mac (MacUpdater.doDownloadUpdate).
describe("electron-updater on macOS", () => {
  it("downloads the arm64 zip of latest-mac.yml on Apple Silicon, under Rosetta too", () => {
    assert.deepEqual(MacArch.pick(true), ["yunoo-0.3.1-arm64.zip"]);
  });

  it("downloads the x64 zip on an Intel Mac", () => {
    assert.deepEqual(MacArch.pick(false), ["yunoo-0.3.1-x64.zip"]);
  });
});

describe("Squirrel.Mac answer", () => {
  it.effect("accepts the update when Squirrel.Mac emits update-downloaded", () =>
    Effect.gen(function* () {
      const squirrel = new NodeEvents.EventEmitter();
      const watch = watchSquirrel(squirrel);
      squirrel.emit("update-downloaded");
      yield* awaitSquirrel(watch.answer, "0.3.1");
      assert.equal(squirrel.listenerCount("error"), 0);
    }),
  );

  it.effect("fails with the refused version when Squirrel.Mac rejects the signature", () =>
    Effect.gen(function* () {
      const squirrel = new NodeEvents.EventEmitter();
      const watch = watchSquirrel(squirrel);
      squirrel.emit("error", new Error("code failed to satisfy specified code requirement(s)"));
      const error = yield* Effect.flip(awaitSquirrel(watch.answer, "0.3.1"));
      assert.equal(error._tag, "ElectronUpdaterRefusedError");
      assert.equal(error._tag === "ElectronUpdaterRefusedError" && error.version, "0.3.1");
      assert.equal(squirrel.listenerCount("update-downloaded"), 0);
    }),
  );

  it.effect("gives up when Squirrel.Mac never answers", () =>
    Effect.gen(function* () {
      const squirrel = new NodeEvents.EventEmitter();
      const watch = watchSquirrel(squirrel);
      const waiting = yield* Effect.forkChild(Effect.flip(awaitSquirrel(watch.answer, "0.3.1")));
      yield* TestClock.adjust(SQUIRREL_ANSWER_TIMEOUT);
      const error = yield* Fiber.join(waiting);
      assert.equal(error._tag, "ElectronUpdaterCheckError");
      watch.stop();
      assert.equal(
        squirrel.listenerCount("update-downloaded") + squirrel.listenerCount("error"),
        0,
      );
    }),
  );
});

describe("checkForUpdates with an update staged", () => {
  it.effect("does not download the staged version again, but downloads a newer one", () =>
    Effect.gen(function* () {
      const staged = yield* make.checkForUpdates({ skipVersion: null, stagedVersion: "0.3.1" });
      assert.isTrue(Option.isNone(staged));
      feed.version = "0.3.2";
      const newer = yield* make.checkForUpdates({ skipVersion: null, stagedVersion: "0.3.1" });
      assert.deepEqual(Option.getOrNull(newer), { version: "0.3.2", releaseNotes: null });
      assert.deepEqual(feed.checksWithAutoDownload, [false, false]);
      assert.deepEqual(fakeUpdater.downloads, ["0.3.2"]);
      assert.isTrue(fakeUpdater.autoDownload);
    }),
  );

  it.effect("gives up on a newer version Squirrel.Mac never fetches, then fails later checks", () =>
    Effect.gen(function* () {
      feed.version = "0.3.3";
      feed.squirrelFetches = false;
      const handedOff = NodeEvents.EventEmitter.once(fakeUpdater, "update-downloaded");
      const checking = yield* Effect.forkChild(
        Effect.flip(make.checkForUpdates({ skipVersion: null, stagedVersion: "0.3.1" })),
      );
      yield* Effect.promise(() => handedOff);
      yield* Effect.yieldNow.pipe(Effect.repeat({ times: 10 }));
      yield* TestClock.adjust(SQUIRREL_ANSWER_TIMEOUT);
      const error = yield* Fiber.join(checking);
      assert.equal(error._tag, "ElectronUpdaterCheckError");
      assert.equal(fakeUpdater.listenerCount("update-downloaded"), 0);
      const next = yield* Effect.flip(
        make.checkForUpdates({ skipVersion: null, stagedVersion: "0.3.1" }),
      );
      assert.equal(next._tag, "ElectronUpdaterCheckError");
      assert.deepEqual(fakeUpdater.downloads, ["0.3.2", "0.3.3"]);
    }),
  );
});
