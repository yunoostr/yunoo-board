import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import * as DesktopShutdown from "../app/DesktopShutdown.ts";
import * as DesktopUpdates from "./DesktopUpdates.ts";
import { makeHarness, NEWER, OFFLINE, UP_TO_DATE } from "./updatesTestHarness.ts";

const startupCheck = TestClock.adjust(DesktopUpdates.STARTUP_CHECK_DELAY);
const intervalCheck = TestClock.adjust(DesktopUpdates.CHECK_INTERVAL);
const settle = Effect.yieldNow.pipe(Effect.repeat({ times: 10 }));

describe("DesktopUpdates", () => {
  it.effect("configures electron-updater for the stable feed with background downloads", () => {
    const harness = makeHarness();
    return Effect.gen(function* () {
      yield* (yield* DesktopUpdates.DesktopUpdates).configure;
      const [options] = harness.updaterOptions;
      assert.deepInclude(options, {
        autoDownload: true,
        autoInstallOnAppQuit: true,
        allowPrerelease: false,
        allowDowngrade: false,
      });
      assert.deepEqual(harness.feedUrls, []);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect(
    "goes through checking, available, downloading and downloaded for a newer version",
    () => {
      const harness = makeHarness({ answers: [NEWER] });
      return Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* TestClock.adjust(Duration.seconds(29));
        assert.equal(harness.checkCount(), 0);
        yield* TestClock.adjust(Duration.seconds(1));

        assert.equal(harness.checkCount(), 1);
        assert.deepEqual(harness.statuses(), [
          "idle",
          "checking",
          "available",
          "downloading",
          "downloading",
          "downloading",
          "downloaded",
          "downloaded",
        ]);
        const state = yield* updates.getState;
        assert.deepInclude(state, {
          status: "downloaded",
          version: "0.3.1",
          currentVersion: "0.3.0",
          releaseNotes: "<p>Fixes</p>",
          releaseUrl: "https://github.com/yunoostr/yunoo-board/releases/tag/v0.3.1",
        });
        assert.isNotNull(state.lastCheckedAt);
        assert.deepEqual(
          harness.sentStates.flatMap((sent) =>
            sent.status === "downloading" ? [sent.percent] : [],
          ),
          [0, 42, 100],
        );
      }).pipe(Effect.provide(harness.layer), Effect.scoped);
    },
  );

  it.effect("returns to idle with a fresh lastCheckedAt when there is no newer version", () => {
    const harness = makeHarness({ answers: [UP_TO_DATE, UP_TO_DATE] });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      yield* startupCheck;
      const first = yield* updates.getState;
      assert.equal(first.status, "idle");
      assert.isNotNull(first.lastCheckedAt);

      yield* intervalCheck;
      const second = yield* updates.getState;
      assert.equal(harness.checkCount(), 2);
      assert.equal(second.status, "idle");
      assert.isTrue(second.lastCheckedAt! > first.lastCheckedAt!);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("turns an offline check into an error without a window, and checks again later", () => {
    const harness = makeHarness({ answers: [OFFLINE, UP_TO_DATE] });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      yield* startupCheck;
      assert.deepInclude(yield* updates.getState, {
        status: "error",
        message: "net::ERR_INTERNET_DISCONNECTED",
      });

      yield* intervalCheck;
      assert.equal(harness.checkCount(), 2);
      assert.equal((yield* updates.getState).status, "idle");
      assert.deepEqual(harness.statuses().slice(-3), ["checking", "idle", "idle"]);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect(
    "sends no request with updateAutoCheck off until the user checks or turns it on",
    () => {
      const harness = makeHarness({ autoCheck: false });
      return Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* startupCheck;
        yield* intervalCheck;
        yield* intervalCheck;
        harness.resume();
        assert.equal(harness.checkCount(), 0);
        assert.isFalse((yield* updates.getState).autoCheck);

        yield* updates.check;
        assert.equal(harness.checkCount(), 1);

        const state = yield* updates.setAutoCheck(true);
        yield* settle;
        assert.equal(harness.checkCount(), 2);
        assert.isTrue(state.autoCheck);
      }).pipe(Effect.provide(harness.layer), Effect.scoped);
    },
  );

  it.effect("does not wait for the download when the switch turns on or a check starts", () => {
    const release = Deferred.makeUnsafe<void>();
    const harness = makeHarness({
      autoCheck: false,
      answers: [{ ...NEWER, hold: Deferred.await(release) }, { events: UP_TO_DATE.events }],
    });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;

      const enabled = yield* updates.setAutoCheck(true);
      assert.isTrue(enabled.autoCheck);
      assert.equal(harness.checkCount(), 1);
      assert.equal((yield* updates.getState).status, "downloading");

      const started = yield* updates.checkInBackground;
      assert.equal(started.status, "downloading");
      assert.equal(harness.checkCount(), 1);

      yield* Deferred.succeed(release, undefined);
      yield* settle;
      assert.equal((yield* updates.getState).status, "downloaded");

      yield* updates.checkInBackground;
      yield* settle;
      assert.equal(harness.checkCount(), 2);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("is disabled and sends no request when the app is not packaged", () => {
    const harness = makeHarness({ isPackaged: false });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      yield* startupCheck;
      yield* intervalCheck;
      harness.resume();
      const state = yield* updates.check;
      assert.deepInclude(state, { status: "disabled", reason: "not-packaged" });
      assert.equal(harness.checkCount(), 0);
      assert.deepEqual(harness.updaterOptions, []);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("is disabled when the app has no app-update.yml", () => {
    const harness = makeHarness({ hasAppUpdateYml: false });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      yield* startupCheck;
      assert.deepInclude(yield* updates.getState, { status: "disabled", reason: "no-feed" });
      assert.equal(harness.checkCount(), 0);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  const DMG = "/Volumes/Yunoo 0.3.0 Installer/yunoo.app";
  const TRANSLOCATED = "/private/var/folders/xy/T/AppTranslocation/4C1D-9E2F/d/yunoo.app";

  it.effect.each([
    {
      name: "an ad hoc signature",
      options: { codesignOutput: "Signature=adhoc" },
      reason: "unsigned",
    },
    {
      name: "no signature",
      options: { codesignOutput: "yunoo.app: code object is not signed at all" },
      reason: "unsigned",
    },
    {
      name: "the mounted disk image",
      options: { bundlePath: DMG, readOnlyPaths: [DMG] },
      reason: "not-in-applications",
    },
    {
      name: "a translocated path",
      options: { bundlePath: TRANSLOCATED },
      reason: "not-in-applications",
    },
    {
      name: "a folder the user cannot write to",
      options: { readOnlyPaths: ["/Applications"] },
      reason: "read-only",
    },
    {
      name: "a bundle the user cannot write to",
      options: { readOnlyPaths: ["/Applications/yunoo.app"] },
      reason: "read-only",
    },
  ] as const)("is disabled on macOS for $name", ({ options, reason }) => {
    const harness = makeHarness(options);
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      yield* startupCheck;
      assert.deepInclude(yield* updates.getState, { status: "disabled", reason });
      assert.equal(harness.checkCount(), 0);
      assert.deepEqual(harness.updaterOptions, []);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("checks the Developer ID signature of the bundle it runs from", () => {
    const harness = makeHarness();
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      assert.deepEqual(harness.commands, [
        "/usr/bin/codesign --display --verbose=2 /Applications/yunoo.app",
      ]);
      assert.equal((yield* updates.getState).status, "idle");
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("updates from a writable external volume", () => {
    const harness = makeHarness({ bundlePath: "/Volumes/External/yunoo.app" });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      assert.equal((yield* updates.getState).status, "idle");
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("skips the signature check only for the mock feed of a local feed build", () => {
    const mockFeed = makeHarness({
      localFeedBuild: true,
      codesignOutput: "Signature=adhoc",
      env: { YUNOO_DESKTOP_MOCK_UPDATE_SERVER_PORT: "4141" },
    });
    const githubFeed = makeHarness({ localFeedBuild: true, codesignOutput: "Signature=adhoc" });
    return Effect.gen(function* () {
      const states = yield* Effect.forEach([mockFeed, githubFeed], (harness) =>
        Effect.gen(function* () {
          const updates = yield* DesktopUpdates.DesktopUpdates;
          yield* updates.configure;
          return yield* updates.getState;
        }).pipe(Effect.provide(harness.layer), Effect.scoped),
      );
      assert.deepEqual(mockFeed.commands, []);
      assert.equal(states[0]?.status, "idle");
      assert.deepInclude(states[1], { status: "disabled", reason: "unsigned" });
    });
  });

  it.effect("moves the app to Applications only when it runs outside of it", () => {
    const outside = makeHarness({ bundlePath: DMG, readOnlyPaths: [DMG] });
    const inside = makeHarness();
    return Effect.gen(function* () {
      const moved = yield* Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        return yield* updates.moveToApplications;
      }).pipe(Effect.provide(outside.layer), Effect.scoped);
      assert.isTrue(moved);
      assert.deepEqual(outside.steps, ["moveToApplicationsFolder"]);

      const notMoved = yield* Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        return yield* updates.moveToApplications;
      }).pipe(Effect.provide(inside.layer), Effect.scoped);
      assert.isFalse(notMoved);
      assert.deepEqual(inside.steps, []);
    });
  });

  it.effect("answers false when the move fails", () => {
    const harness = makeHarness({ bundlePath: TRANSLOCATED, moveFails: true });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      assert.isFalse(yield* updates.moveToApplications);
      assert.deepEqual(harness.steps, ["moveToApplicationsFolder"]);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("reads the local mock feed when its port is set in a local feed build", () => {
    const harness = makeHarness({
      localFeedBuild: true,
      env: { YUNOO_DESKTOP_MOCK_UPDATE_SERVER_PORT: "4141" },
    });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      assert.deepEqual(harness.feedUrls, ["http://localhost:4141"]);
      assert.equal((yield* updates.getState).status, "idle");
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("ignores the mock feed port in a release build", () => {
    const harness = makeHarness({ env: { YUNOO_DESKTOP_MOCK_UPDATE_SERVER_PORT: "4141" } });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      assert.deepEqual(harness.feedUrls, []);
      assert.equal((yield* updates.getState).status, "idle");
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect(
    "ignores the mock feed port when the app is not packaged, even in a local build",
    () => {
      const harness = makeHarness({
        isPackaged: false,
        localFeedBuild: true,
        env: { YUNOO_DESKTOP_MOCK_UPDATE_SERVER_PORT: "4141" },
      });
      return Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        assert.deepEqual(harness.feedUrls, []);
        assert.equal((yield* updates.getState).status, "disabled");
      }).pipe(Effect.provide(harness.layer), Effect.scoped);
    },
  );

  it.effect("reaches downloaded from the check result when no downloaded event came", () => {
    const harness = makeHarness({
      answers: [
        {
          events: [
            { type: "update-available", version: "0.3.1" },
            { type: "download-progress", percent: 100 },
          ],
          downloaded: { version: "0.3.1", releaseNotes: null },
        },
      ],
    });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      yield* startupCheck;
      assert.deepInclude(yield* updates.getState, {
        status: "downloaded",
        version: "0.3.1",
        releaseNotes: null,
      });
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("rejects a manifest version that is not a plain semver", () => {
    const harness = makeHarness({
      answers: [
        {
          events: [],
          downloaded: { version: "0.3.1/../../evil", releaseNotes: null },
        },
      ],
    });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      yield* startupCheck;
      assert.deepInclude(yield* updates.getState, {
        status: "error",
        message: "The update feed returned an invalid version.",
      });
      assert.isFalse(yield* updates.install("0.3.1/../../evil"));
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("runs one check at a time", () =>
    Effect.gen(function* () {
      const release = yield* Deferred.make<void>();
      const harness = makeHarness({
        answers: [{ events: UP_TO_DATE.events, hold: Deferred.await(release) }],
      });
      yield* Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* startupCheck;
        yield* updates.check;
        assert.equal(harness.checkCount(), 1);
        yield* Deferred.succeed(release, undefined);
        yield* settle;
        yield* updates.check;
        assert.equal(harness.checkCount(), 2);
      }).pipe(Effect.provide(harness.layer), Effect.scoped);
    }),
  );

  it.effect("checks on wake only when the last check is more than 4 hours old", () => {
    const harness = makeHarness();
    return Effect.gen(function* () {
      yield* (yield* DesktopUpdates.DesktopUpdates).configure;
      harness.resume();
      assert.equal(harness.checkCount(), 1);
      yield* TestClock.adjust(Duration.hours(3));
      harness.resume();
      assert.equal(harness.checkCount(), 2);
      yield* TestClock.adjust(Duration.minutes(59));
      harness.resume();
      assert.equal(harness.checkCount(), 2);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("turns an update Squirrel.Mac refuses into an error and stays open", () => {
    const squirrelError =
      "Code signature at URL file:///cache/yunoo.app/ did not pass validation: code failed to satisfy specified code requirement(s)";
    const harness = makeHarness({
      answers: [
        { events: [...NEWER.events, { type: "error", message: squirrelError }], refused: "0.3.1" },
      ],
    });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      yield* startupCheck;
      assert.deepInclude(yield* updates.getState, {
        status: "error",
        message: "macOS refused to install the update.",
      });
      assert.notInclude(harness.statuses(), "downloaded");
      assert.isFalse(yield* updates.install("0.3.1"));
      yield* TestClock.adjust(DesktopUpdates.INSTALL_QUIT_TIMEOUT);
      assert.deepEqual(harness.steps, []);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("does not download a version Squirrel.Mac refused again, but tries a newer one", () => {
    const harness = makeHarness({
      answers: [
        { events: NEWER.events.slice(0, 1), refused: "0.3.1" },
        { events: NEWER.events.slice(0, 1), refused: "0.3.1" },
        {
          events: [{ type: "update-available", version: "0.3.2" }],
          downloaded: { version: "0.3.2", releaseNotes: null },
        },
      ],
    });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      yield* startupCheck;
      yield* intervalCheck;
      assert.deepEqual(
        harness.checkOptions.map((options) => options.skipVersion),
        [null, "0.3.1"],
      );
      // The second check announces 0.3.1 again but never shows it as available or downloading.
      assert.deepEqual(harness.statuses().slice(-3), ["checking", "error", "error"]);
      yield* intervalCheck;
      assert.equal(harness.checkOptions[2]?.skipVersion, "0.3.1");
      assert.deepInclude(yield* updates.getState, { status: "downloaded", version: "0.3.2" });
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect(
    "passes the staged version to a check that runs with an update already downloaded",
    () => {
      const harness = makeHarness({ answers: [NEWER, NEWER] });
      return Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* startupCheck;
        yield* updates.check;
        assert.deepEqual(
          harness.checkOptions.map((options) => options.stagedVersion),
          [null, "0.3.1"],
        );
        assert.deepInclude(yield* updates.getState, { status: "downloaded", version: "0.3.1" });
      }).pipe(Effect.provide(harness.layer), Effect.scoped);
    },
  );

  it.effect(
    "keeps the staged update when a newer one fails, and tries it at the next check",
    () => {
      const announced = { type: "update-available", version: "0.3.2" } as const;
      const downloaded = { version: "0.3.2", releaseNotes: null };
      const harness = makeHarness({
        answers: [
          NEWER,
          { events: [announced, { type: "download-progress", percent: 100 }], fails: true },
          { events: [announced], downloaded },
        ],
      });
      return Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* startupCheck;
        yield* intervalCheck;
        assert.deepInclude(yield* updates.getState, { status: "downloaded", version: "0.3.1" });
        yield* intervalCheck;
        assert.deepEqual(
          harness.checkOptions.map((options) => options.stagedVersion),
          [null, "0.3.1", "0.3.1"],
        );
        assert.deepInclude(yield* updates.getState, { status: "downloaded", version: "0.3.2" });
      }).pipe(Effect.provide(harness.layer), Effect.scoped);
    },
  );

  it.effect("refuses to install a version other than the downloaded one", () => {
    const harness = makeHarness({ answers: [NEWER] });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      assert.isFalse(yield* updates.install("0.3.1"));
      yield* startupCheck;
      assert.isFalse(yield* updates.install("0.3.2"));
      assert.isFalse(yield* updates.install("0.3.0"));
      assert.deepEqual(harness.steps, []);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("installs after the same shutdown as Quit, and relaunches if the app stays", () => {
    const harness = makeHarness({ answers: [NEWER] });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      const shutdown = yield* DesktopShutdown.DesktopShutdown;
      yield* updates.configure;
      yield* startupCheck;

      assert.isTrue(yield* updates.install("0.3.1"));
      yield* shutdown.awaitRequest;
      assert.deepEqual(harness.steps, ["flushMainWindowBounds", "destroyAll"]);
      assert.isFalse(yield* updates.install("0.3.1"));

      yield* shutdown.markComplete;
      yield* settle;
      assert.deepEqual(harness.steps, ["flushMainWindowBounds", "destroyAll", "quitAndInstall"]);

      yield* TestClock.adjust(DesktopUpdates.INSTALL_QUIT_TIMEOUT);
      assert.deepEqual(harness.steps.slice(-2), ["relaunch", "exit 0"]);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("relaunches the current version when installing fails after the shutdown", () => {
    const harness = makeHarness({ answers: [NEWER], quitAndInstallFails: true });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      const shutdown = yield* DesktopShutdown.DesktopShutdown;
      yield* updates.configure;
      yield* startupCheck;
      assert.isTrue(yield* updates.install("0.3.1"));
      yield* shutdown.markComplete;
      yield* settle;
      assert.deepEqual(harness.steps.slice(-3), ["quitAndInstall", "relaunch", "exit 0"]);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });
});

describe("DesktopUpdates on Windows", () => {
  it.effect("quits without relaunching when the installer does not quit the app", () => {
    const harness = makeHarness({ platform: "win32", answers: [NEWER] });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      const shutdown = yield* DesktopShutdown.DesktopShutdown;
      yield* updates.configure;
      yield* startupCheck;
      assert.isTrue(yield* updates.install("0.3.1"));
      yield* shutdown.markComplete;
      yield* settle;
      yield* TestClock.adjust(DesktopUpdates.INSTALL_QUIT_TIMEOUT);
      // The NSIS installer may already run: a relaunched app would hold the files it replaces.
      assert.deepEqual(harness.steps.slice(-2), ["quitAndInstall", "quit"]);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });
});

describe("DesktopUpdates on Linux", () => {
  const APPIMAGE = "/home/ada/Applications/yunoo-x86_64.AppImage";
  const MOUNT = "/tmp/.mount_yunooAbC123";
  const RUNNING_APPIMAGE = {
    platform: "linux",
    env: { APPIMAGE, APPDIR: MOUNT },
    linuxResourcesPath: `${MOUNT}/resources`,
  } as const;
  const ANNOUNCED = { events: [{ type: "update-available", version: "0.3.1" }] } as const;

  it.effect("replaces a writable AppImage with background downloads", () => {
    const harness = makeHarness({
      ...RUNNING_APPIMAGE,
      answers: [NEWER],
    });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      assert.deepInclude(harness.updaterOptions[0], { autoDownload: true });
      yield* startupCheck;
      assert.deepInclude(yield* updates.getState, { status: "downloaded", version: "0.3.1" });
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("links the new AppImage when its folder is read-only, and downloads nothing", () => {
    const harness = makeHarness({
      ...RUNNING_APPIMAGE,
      readOnlyPaths: ["/home/ada/Applications"],
      answers: [ANNOUNCED],
    });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      assert.deepInclude(harness.updaterOptions[0], {
        autoDownload: false,
        autoInstallOnAppQuit: false,
      });
      yield* startupCheck;
      assert.deepInclude(yield* updates.getState, {
        status: "available",
        version: "0.3.1",
        manualInstall: {
          kind: "appimage",
          url: "https://github.com/yunoostr/yunoo-board/releases/download/v0.3.1/yunoo-x86_64.AppImage",
        },
      });
      assert.isFalse(yield* updates.install("0.3.1"));
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("announces the .deb with its link and apt command, and stays available", () => {
    const harness = makeHarness({
      platform: "linux",
      packageType: "deb\n",
      answers: [ANNOUNCED, ANNOUNCED],
    });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      assert.deepInclude(harness.updaterOptions[0], { autoDownload: false });
      yield* startupCheck;
      yield* intervalCheck;
      assert.deepEqual(harness.statuses(), [
        "idle",
        "checking",
        "available",
        "available",
        "checking",
        "available",
        "available",
      ]);
      assert.deepInclude(yield* updates.getState, {
        status: "available",
        version: "0.3.1",
        manualInstall: {
          kind: "deb",
          url: "https://github.com/yunoostr/yunoo-board/releases/download/v0.3.1/yunoo-0.3.1-amd64.deb",
          command: "sudo apt install ./yunoo-0.3.1-amd64.deb",
        },
      });
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("refuses a .deb version that would end up in the apt command", () => {
    const harness = makeHarness({
      platform: "linux",
      packageType: "deb",
      answers: [{ events: [{ type: "update-available", version: "0.3.1; rm -rf ~" }] }],
    });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      yield* startupCheck;
      assert.deepInclude(yield* updates.getState, {
        status: "error",
        message: "The update feed returned an invalid version.",
      });
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("is disabled for an install that is neither an AppImage nor the .deb", () => {
    const harness = makeHarness({ platform: "linux" });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      yield* startupCheck;
      assert.deepInclude(yield* updates.getState, {
        status: "disabled",
        reason: "unsupported-install",
      });
      assert.equal(harness.checkCount(), 0);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("links the new AppImage when the updater cache is on another disk", () => {
    const harness = makeHarness({
      ...RUNNING_APPIMAGE,
      devices: { [APPIMAGE]: 2n },
      answers: [ANNOUNCED],
    });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      assert.deepInclude(harness.updaterOptions[0], { autoDownload: false });
      yield* startupCheck;
      assert.deepInclude(yield* updates.getState, {
        status: "available",
        manualInstall: {
          kind: "appimage",
          url: "https://github.com/yunoostr/yunoo-board/releases/download/v0.3.1/yunoo-x86_64.AppImage",
        },
      });
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("treats a .deb started from another AppImage's terminal as the .deb", () => {
    const harness = makeHarness({
      platform: "linux",
      env: { APPIMAGE, APPDIR: MOUNT },
      packageType: "deb",
      answers: [ANNOUNCED],
    });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      assert.deepEqual(harness.steps, ["forgetAppImage"]);
      assert.deepInclude(harness.updaterOptions[0], { autoDownload: false });
      yield* startupCheck;
      assert.deepInclude(yield* updates.getState, {
        status: "available",
        manualInstall: {
          kind: "deb",
          url: "https://github.com/yunoostr/yunoo-board/releases/download/v0.3.1/yunoo-0.3.1-amd64.deb",
          command: "sudo apt install ./yunoo-0.3.1-amd64.deb",
        },
      });
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });

  it.effect("disables an unpacked app that inherited APPIMAGE without its mount", () => {
    const harness = makeHarness({ platform: "linux", env: { APPIMAGE } });
    return Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      assert.deepInclude(yield* updates.getState, {
        status: "disabled",
        reason: "unsupported-install",
      });
      assert.deepEqual(harness.updaterOptions, []);
      assert.deepEqual(harness.steps, ["forgetAppImage"]);
    }).pipe(Effect.provide(harness.layer), Effect.scoped);
  });
});
