import * as NodeEvents from "node:events";

import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

vi.mock("electron", () => ({ autoUpdater: undefined }));

import { MacUpdater } from "electron-updater";

import { ElectronUpdaterRefusedError, watchSquirrel } from "./ElectronUpdater.ts";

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

describe("watchSquirrel", () => {
  it("resolves when Squirrel.Mac accepts the update, and stops listening", async () => {
    const squirrel = new NodeEvents.EventEmitter();
    const watch = watchSquirrel(squirrel);
    squirrel.emit("update-downloaded");
    await watch.ready;
    assert.equal(squirrel.listenerCount("error"), 0);
  });

  it("fails with a refusal when Squirrel.Mac rejects the signature", async () => {
    const squirrel = new NodeEvents.EventEmitter();
    const watch = watchSquirrel(squirrel);
    squirrel.emit("error", new Error("code failed to satisfy specified code requirement(s)"));
    const error = await watch.ready.then(
      () => null,
      (cause: Error) => cause,
    );
    assert.instanceOf(error, ElectronUpdaterRefusedError);
    assert.equal(squirrel.listenerCount("update-downloaded"), 0);
  });

  it("removes its listeners when the check ends without an update", () => {
    const squirrel = new NodeEvents.EventEmitter();
    watchSquirrel(squirrel).stop();
    assert.equal(squirrel.listenerCount("update-downloaded") + squirrel.listenerCount("error"), 0);
  });
});
