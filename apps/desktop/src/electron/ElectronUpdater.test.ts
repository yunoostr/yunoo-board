import * as NodeEvents from "node:events";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vite-plus/test";

vi.mock("electron", () => ({ autoUpdater: undefined }));

import { MacUpdater } from "electron-updater";

import { awaitSquirrel, SQUIRREL_ANSWER_TIMEOUT, watchSquirrel } from "./ElectronUpdater.ts";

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
