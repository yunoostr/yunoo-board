import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

vi.mock("electron", () => ({ autoUpdater: undefined }));

import { MacUpdater } from "electron-updater";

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
