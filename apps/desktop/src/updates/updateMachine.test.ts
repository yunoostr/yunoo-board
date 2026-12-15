import { assert, describe, it } from "vite-plus/test";

import * as Machine from "./updateMachine.ts";

const idle = Machine.initialState("0.3.0", true, null);
const downloaded = Machine.onDownloaded(idle, {
  version: "0.3.1",
  releaseNotes: null,
  releaseUrl: "https://github.com/yunoostr/yunoo-board/releases/tag/v0.3.1",
});

describe("updateMachine", () => {
  it("starts disabled with its reason, or idle", () => {
    assert.deepEqual(Machine.initialState("0.3.0", false, "not-packaged"), {
      currentVersion: "0.3.0",
      lastCheckedAt: null,
      autoCheck: false,
      status: "disabled",
      reason: "not-packaged",
    });
    assert.equal(idle.status, "idle");
  });

  it("walks a found update from checking to downloaded, keeping the common fields", () => {
    const checking = Machine.onCheckStart(idle);
    const available = Machine.onUpdateAvailable(checking, "0.3.1");
    const downloading = Machine.onDownloadProgress(available, 41.9);
    const done = Machine.onDownloaded(downloading, {
      version: "0.3.1",
      releaseNotes: "notes",
      releaseUrl: "url",
    });
    const finished = Machine.onCheckFinish(done, "2026-12-12T10:00:00.000Z");
    assert.deepEqual(
      [checking, available, downloading, done].map((state) => state.status),
      ["checking", "available", "downloading", "downloaded"],
    );
    assert.deepInclude(downloading, { version: "0.3.1", percent: 41 });
    assert.deepEqual(finished, {
      currentVersion: "0.3.0",
      lastCheckedAt: "2026-12-12T10:00:00.000Z",
      autoCheck: true,
      status: "downloaded",
      version: "0.3.1",
      releaseNotes: "notes",
      releaseUrl: "url",
    });
  });

  it("returns to idle when a check finds nothing or ends without an answer", () => {
    assert.equal(Machine.onUpdateNotAvailable(Machine.onCheckStart(idle)).status, "idle");
    assert.deepInclude(Machine.onCheckFinish(Machine.onCheckStart(idle), "t"), {
      status: "idle",
      lastCheckedAt: "t",
    });
  });

  it("keeps the same state for progress within the same whole percent", () => {
    const downloading = Machine.onDownloadProgress(Machine.onUpdateAvailable(idle, "0.3.1"), 10.2);
    assert.strictEqual(Machine.onDownloadProgress(downloading, 10.9), downloading);
    assert.strictEqual(Machine.onDownloadProgress(idle, 50), idle);
  });

  it("reports errors, and a later check starts over", () => {
    const failed = Machine.onError(Machine.onCheckStart(idle), "offline");
    assert.deepInclude(failed, { status: "error", message: "offline" });
    assert.equal(Machine.onCheckStart(failed).status, "checking");
  });

  it("keeps a downloaded update through later checks, errors and the same offer", () => {
    assert.strictEqual(Machine.onCheckStart(downloaded), downloaded);
    assert.strictEqual(Machine.onError(downloaded, "offline"), downloaded);
    assert.strictEqual(Machine.onUpdateNotAvailable(downloaded), downloaded);
    assert.strictEqual(Machine.onUpdateAvailable(downloaded, "0.3.1"), downloaded);
  });

  it("keeps a downloaded update installable until a newer one has downloaded", () => {
    const offered = Machine.onUpdateAvailable(Machine.onCheckStart(downloaded), "0.3.2");
    const midway = Machine.onDownloadProgress(Machine.onDownloadProgress(offered, 0), 40);
    assert.strictEqual(midway, downloaded);
    assert.deepInclude(
      Machine.onDownloaded(midway, {
        version: "0.3.2",
        releaseNotes: null,
        releaseUrl: "https://github.com/yunoostr/yunoo-board/releases/tag/v0.3.2",
      }),
      { status: "downloaded", version: "0.3.2" },
    );
  });

  it("carries the auto-check flag", () => {
    assert.isFalse(Machine.withAutoCheck(downloaded, false).autoCheck);
  });
});
