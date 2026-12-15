import {
  DesktopUpdateStateSchema,
  type DesktopUpdateDisabledReason,
  type DesktopUpdateManualInstall,
  type DesktopUpdateState,
} from "@yunoo/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { relaunchStoppedApp, requestDesktopShutdownAndWait } from "../app/DesktopLifecycle.ts";
import { makeComponentLogger } from "../app/DesktopObservability.ts";
import * as DesktopShutdown from "../app/DesktopShutdown.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronPowerMonitor from "../electron/ElectronPowerMonitor.ts";
import * as ElectronUpdater from "../electron/ElectronUpdater.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as IpcChannels from "../ipc/channels.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import { LocalUpdateFeedBuild } from "./LocalUpdateFeedBuild.ts";
import * as Machine from "./updateMachine.ts";

export const STARTUP_CHECK_DELAY = Duration.seconds(30);
export const CHECK_INTERVAL = Duration.hours(4);
export const INSTALL_QUIT_TIMEOUT = Duration.seconds(30);

const encodeState = Schema.encodeEffect(DesktopUpdateStateSchema);

const RELEASE_URL_PREFIX = "https://github.com/yunoostr/yunoo-board/releases/tag/v";
const RELEASE_DOWNLOAD_PREFIX = "https://github.com/yunoostr/yunoo-board/releases/download/v";
const RELEASE_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/** A Linux install the app cannot replace: it announces the update and links the package. */
type ManualPackage = DesktopUpdateManualInstall["kind"];

const manualInstallFor = (
  kind: ManualPackage,
  version: string,
  arch: "x64" | "arm64" | "other",
): DesktopUpdateManualInstall => {
  if (kind === "appimage") {
    const fileName = `yunoo-${arch === "arm64" ? "arm64" : "x86_64"}.AppImage`;
    return { kind, url: `${RELEASE_DOWNLOAD_PREFIX}${version}/${fileName}` };
  }
  const fileName = `yunoo-${version}-${arch === "arm64" ? "arm64" : "amd64"}.deb`;
  return {
    kind,
    url: `${RELEASE_DOWNLOAD_PREFIX}${version}/${fileName}`,
    command: `sudo apt install ./${fileName}`,
  };
};

type CheckReason = "startup" | "interval" | "resume" | "auto-check-enabled" | "manual";

export class DesktopUpdates extends Context.Service<
  DesktopUpdates,
  {
    readonly getState: Effect.Effect<DesktopUpdateState>;
    /** Wires electron-updater and starts the automatic checks; needs the app to be ready. */
    readonly configure: Effect.Effect<void, never, Scope.Scope>;
    /** Resolves after the check and any download it starts; use `checkInBackground` to not wait. */
    readonly check: Effect.Effect<DesktopUpdateState>;
    /** Starts a check without waiting for its download, and returns the state as it is now. */
    readonly checkInBackground: Effect.Effect<DesktopUpdateState>;
    /** Runs the same shutdown as Quit, then installs. False when `version` is not the download. */
    readonly install: (version: string) => Effect.Effect<boolean>;
    readonly setAutoCheck: (
      enabled: boolean,
    ) => Effect.Effect<DesktopUpdateState, DesktopAppSettings.DesktopSettingsWriteError>;
    /** macOS: false when the app was not moved, otherwise it quits and relaunches. */
    readonly moveToApplications: Effect.Effect<boolean>;
  }
>()("@yunoo/desktop/updates/DesktopUpdates") {}

const { logInfo, logWarning, logError } = makeComponentLogger("desktop-updater");

/** @public */
export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const config = yield* DesktopConfig.DesktopConfig;
  const localFeedBuild = yield* LocalUpdateFeedBuild;
  const fileSystem = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const settings = yield* DesktopAppSettings.DesktopAppSettings;
  const desktopState = yield* DesktopState.DesktopState;
  const electronApp = yield* ElectronApp.ElectronApp;
  const electronUpdater = yield* ElectronUpdater.ElectronUpdater;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const powerMonitor = yield* ElectronPowerMonitor.ElectronPowerMonitor;
  const shutdownContext = yield* Effect.context<
    | DesktopShutdown.DesktopShutdown
    | DesktopWindow.DesktopWindow
    | ElectronApp.ElectronApp
    | DesktopEnvironment.DesktopEnvironment
  >();

  const stateRef = yield* Ref.make(
    Machine.initialState(environment.appVersion, true, "not-packaged"),
  );
  const lastCheckStartRef = yield* Ref.make(Option.none<number>());
  const refusedVersionRef = yield* Ref.make<string | null>(null);
  const checkLock = yield* Semaphore.make(1);

  const setState = Effect.fnUntraced(function* (
    update: (state: DesktopUpdateState) => DesktopUpdateState,
  ) {
    const previous = yield* Ref.get(stateRef);
    const next = update(previous);
    if (next === previous) return next;
    yield* Ref.set(stateRef, next);
    yield* electronWindow.sendAll(
      IpcChannels.UPDATE_STATE_CHANNEL,
      yield* encodeState(next).pipe(Effect.orDie),
    );
    return next;
  });

  const isWritable = (target: string) =>
    fileSystem.access(target, { writable: true }).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );

  // Squirrel.Mac replaces the bundle in place and needs a signed app:
  // https://www.electronjs.org/docs/latest/api/auto-updater#macos
  const resolveMacBlocker = Effect.gen(
    function* (): Effect.fn.Return<DesktopUpdateDisabledReason | null> {
      const bundle = environment.path.resolve(environment.resourcesPath, "..", "..");
      if (bundle.includes("/AppTranslocation/")) return "not-in-applications";
      if (!(yield* isWritable(bundle)) || !(yield* isWritable(environment.path.dirname(bundle)))) {
        return bundle.startsWith("/Volumes/") ? "not-in-applications" : "read-only";
      }
      if (localFeedBuild && Option.isSome(config.mockUpdateServerPort)) return null;
      const signature = yield* spawner
        .string(ChildProcess.make("/usr/bin/codesign", ["--display", "--verbose=2", bundle]), {
          includeStderr: true,
        })
        .pipe(Effect.orElseSucceed(() => ""));
      return /^Authority=Developer ID Application: /m.test(signature) ? null : "unsigned";
    },
  );

  // electron-updater keeps its download under XDG_CACHE_HOME (or ~/.cache), which may not exist yet.
  const updaterCacheDevice = Effect.gen(function* () {
    const cacheBase = Option.getOrElse(config.xdgCacheHome, () =>
      environment.path.join(environment.homeDirectory, ".cache"),
    );
    return yield* fileSystem.stat(cacheBase).pipe(
      Effect.catch(() => fileSystem.stat(environment.homeDirectory)),
      Effect.map((info) => Option.some(info.dev)),
      Effect.orElseSucceed(() => Option.none<bigint>()),
    );
  });

  // electron-updater unlinks the file APPIMAGE names, then moves the download there.
  const resolveAppImageInstall = Effect.fn("desktop.updates.resolveAppImageInstall")(function* (
    appImage: string,
  ) {
    const writable =
      (yield* isWritable(appImage)) && (yield* isWritable(environment.path.dirname(appImage)));
    if (!writable) {
      yield* logWarning("the AppImage or its folder is read-only: the update is manual", {
        appImage,
      });
      return "appimage" as const;
    }
    const appImageDevice = yield* fileSystem.stat(appImage).pipe(
      Effect.map((info) => Option.some(info.dev)),
      Effect.orElseSucceed(() => Option.none<bigint>()),
    );
    const cacheDevice = yield* updaterCacheDevice;
    if (
      Option.isNone(appImageDevice) ||
      Option.isNone(cacheDevice) ||
      appImageDevice.value !== cacheDevice.value
    ) {
      yield* logWarning(
        "the AppImage is not on the same disk as the updater cache: the update is manual",
        { appImage },
      );
      return "appimage" as const;
    }
    return null;
  });

  // electron-builder writes resources/package-type in the .deb.
  const resolveLinuxInstall = Effect.gen(function* (): Effect.fn.Return<{
    readonly disabledReason: "unsupported-install" | null;
    readonly manualPackage: ManualPackage | null;
  }> {
    if (Option.isSome(environment.appImagePath)) {
      return {
        disabledReason: null,
        manualPackage: yield* resolveAppImageInstall(environment.appImagePath.value),
      };
    }
    if (Option.isSome(config.appImagePath)) {
      yield* logWarning("ignored an APPIMAGE this app does not run from", {
        appImage: config.appImagePath.value,
        resourcesPath: environment.resourcesPath,
      });
      yield* electronUpdater.forgetAppImage;
    }
    const packageType = yield* fileSystem
      .readFileString(environment.path.join(environment.resourcesPath, "package-type"))
      .pipe(
        Effect.map((text) => text.trim()),
        Effect.orElseSucceed(() => ""),
      );
    return packageType === "deb"
      ? { disabledReason: null, manualPackage: "deb" }
      : { disabledReason: "unsupported-install", manualPackage: null };
  });

  const resolveFeed = Effect.gen(function* (): Effect.fn.Return<{
    readonly disabledReason: DesktopUpdateDisabledReason | null;
    readonly mockPort: Option.Option<number>;
    readonly manualPackage: ManualPackage | null;
  }> {
    if (!environment.isPackaged || environment.isDevelopment) {
      return {
        disabledReason: "not-packaged",
        mockPort: Option.none<number>(),
        manualPackage: null,
      };
    }
    const macBlocker = environment.platform === "darwin" ? yield* resolveMacBlocker : null;
    if (macBlocker !== null) {
      return { disabledReason: macBlocker, mockPort: Option.none<number>(), manualPackage: null };
    }
    const appUpdateYml = environment.path.join(environment.resourcesPath, "app-update.yml");
    const hasFeed = yield* fileSystem.exists(appUpdateYml).pipe(Effect.orElseSucceed(() => false));
    if (!localFeedBuild && Option.isSome(config.mockUpdateServerPort)) {
      yield* logWarning("ignored the mock update feed port: this is not a local feed build");
    }
    const mockPort = localFeedBuild ? config.mockUpdateServerPort : Option.none<number>();
    if (!hasFeed) return { disabledReason: "no-feed", mockPort, manualPackage: null };
    if (environment.platform !== "linux") {
      return { disabledReason: null, mockPort, manualPackage: null };
    }
    return { ...(yield* resolveLinuxInstall), mockPort };
  });

  const markDownloaded = Effect.fn("desktop.updates.markDownloaded")(function* (
    downloaded: ElectronUpdater.ElectronUpdaterDownload,
  ) {
    if (!RELEASE_VERSION.test(downloaded.version)) {
      yield* logError("the update feed returned an invalid version", {
        version: downloaded.version.slice(0, 100),
      });
      yield* setState((state) =>
        Machine.onError(state, "The update feed returned an invalid version."),
      );
      return;
    }
    yield* logInfo("update ready to install", { version: downloaded.version });
    yield* setState((state) =>
      Machine.onDownloaded(state, {
        version: downloaded.version,
        releaseNotes: downloaded.releaseNotes,
        releaseUrl: `${RELEASE_URL_PREFIX}${downloaded.version}`,
      }),
    );
  });

  const runCheck = (reason: CheckReason) =>
    checkLock
      .withPermitsIfAvailable(1)(
        Effect.gen(function* () {
          if ((yield* Ref.get(stateRef)).status === "disabled") return;
          if (yield* Ref.get(desktopState.quitting)) return;
          yield* Ref.set(lastCheckStartRef, Option.some(yield* Clock.currentTimeMillis));
          const started = yield* setState(Machine.onCheckStart);
          yield* logInfo("checking for updates", { reason });
          yield* electronUpdater
            .checkForUpdates({
              skipVersion: yield* Ref.get(refusedVersionRef),
              stagedVersion: started.status === "downloaded" ? started.version : null,
            })
            .pipe(
              Effect.flatMap(Option.match({ onNone: () => Effect.void, onSome: markDownloaded })),
              Effect.catchTags({
                ElectronUpdaterCheckError: (error) =>
                  logError(error.message, { reason, cause: String(error.cause) }).pipe(
                    Effect.andThen(
                      setState((state) =>
                        state.status === "error" ? state : Machine.onError(state, error.message),
                      ),
                    ),
                  ),
                ElectronUpdaterRefusedError: (error) =>
                  logError(error.message, {
                    reason,
                    version: error.version,
                    cause: String(error.cause),
                  }).pipe(
                    Effect.andThen(Ref.set(refusedVersionRef, error.version)),
                    Effect.andThen(setState((state) => Machine.onError(state, error.message))),
                  ),
              }),
            );
          const checkedAt = DateTime.formatIso(yield* DateTime.now);
          yield* setState((state) => Machine.onCheckFinish(state, checkedAt));
        }),
      )
      .pipe(
        Effect.tap((ran) =>
          Option.isNone(ran) ? logInfo("update check already running", { reason }) : Effect.void,
        ),
        Effect.asVoid,
      );

  // The yield lets the forked check reach its first wait, so the state read after it is "checking".
  const runCheckInBackground = (reason: CheckReason) =>
    Effect.forkDetach(runCheck(reason)).pipe(Effect.andThen(Effect.yieldNow));

  const autoCheck = Effect.fn("desktop.updates.autoCheck")(function* (reason: CheckReason) {
    if (!(yield* settings.get).updateAutoCheck) return;
    yield* runCheck(reason);
  });

  // The version ends up in a URL and a shell command the user copies.
  const announceManualUpdate = Effect.fn("desktop.updates.announceManualUpdate")(function* (
    version: string,
    manualPackage: ManualPackage,
  ) {
    if (!RELEASE_VERSION.test(version)) {
      yield* logError("the update feed returned an invalid version", {
        version: version.slice(0, 100),
      });
      yield* setState((state) =>
        Machine.onError(state, "The update feed returned an invalid version."),
      );
      return;
    }
    const manualInstall = manualInstallFor(manualPackage, version, environment.runtimeInfo.appArch);
    yield* logInfo("update available to install by hand", { version, url: manualInstall.url });
    yield* setState((state) => Machine.onUpdateAvailable(state, version, manualInstall));
  });

  const announceDownload = (version: string) =>
    logInfo("update available", { version }).pipe(
      Effect.andThen(setState((state) => Machine.onUpdateAvailable(state, version))),
      // autoDownload starts the download as soon as electron-updater announces the update.
      Effect.andThen(setState((state) => Machine.onDownloadProgress(state, 0))),
    );

  const handleEvent = (
    event: ElectronUpdater.ElectronUpdaterEvent,
    manualPackage: ManualPackage | null,
  ) => {
    switch (event.type) {
      case "update-available":
        if (manualPackage !== null) return announceManualUpdate(event.version, manualPackage);
        return Ref.get(refusedVersionRef).pipe(
          Effect.flatMap((refused) =>
            refused === event.version
              ? logInfo("update available, already refused by macOS", { version: event.version })
              : announceDownload(event.version),
          ),
        );
      case "update-not-available":
        return logInfo("no update available").pipe(
          Effect.andThen(setState(Machine.onUpdateNotAvailable)),
        );
      case "download-progress":
        return setState((state) => Machine.onDownloadProgress(state, event.percent)).pipe(
          Effect.flatMap((state) =>
            state.status === "downloading" && state.percent % 10 === 0
              ? logInfo("downloading update", { version: state.version, percent: state.percent })
              : Effect.void,
          ),
        );
      case "update-downloaded":
        return fileSystem.stat(event.file).pipe(
          Effect.map((info) => Number(info.size)),
          Effect.orElseSucceed(() => null),
          Effect.flatMap((fileBytes) =>
            logInfo("update downloaded", {
              version: event.version,
              download:
                event.fetchedBytes === 0
                  ? "cached"
                  : fileBytes !== null && event.fetchedBytes < fileBytes
                    ? "differential"
                    : "full",
              fetchedBytes: event.fetchedBytes,
              fileBytes,
            }),
          ),
        );
      case "error":
        return logWarning("updater error", { message: event.message }).pipe(
          Effect.andThen(setState((state) => Machine.onError(state, event.message))),
        );
    }
  };

  const configure = Effect.gen(function* () {
    const context = yield* Effect.context<never>();
    const runFork = Effect.runForkWith(context);
    const { updateAutoCheck } = yield* settings.get;
    const { disabledReason, mockPort, manualPackage } = yield* resolveFeed;
    yield* setState(() =>
      Machine.initialState(environment.appVersion, updateAutoCheck, disabledReason),
    );
    if (disabledReason !== null) {
      yield* logInfo("automatic updates disabled", { reason: disabledReason });
      return;
    }

    yield* electronUpdater.setOptions({
      autoDownload: manualPackage === null,
      autoInstallOnAppQuit: manualPackage === null,
      allowPrerelease: false,
      allowDowngrade: false,
      logger: {
        info: (message) => void runFork(logInfo(String(message))),
        warn: (message) => void runFork(logWarning(String(message))),
        error: (message) => void runFork(logError(String(message))),
        debug: () => undefined,
      },
    });
    if (Option.isSome(mockPort)) {
      const url = `http://localhost:${mockPort.value}`;
      yield* electronUpdater.setGenericFeedUrl(url);
      yield* logWarning("using the local mock update feed", { url });
    }
    yield* electronUpdater.onEvent((event) => void runFork(handleEvent(event, manualPackage)));

    yield* Effect.sleep(STARTUP_CHECK_DELAY).pipe(
      Effect.andThen(autoCheck("startup")),
      Effect.andThen(
        Effect.sleep(CHECK_INTERVAL).pipe(Effect.andThen(autoCheck("interval")), Effect.forever),
      ),
      Effect.forkScoped,
    );
    // Timers stop while the computer sleeps, so a long sleep would delay the next check by hours.
    yield* powerMonitor.onSimpleEvent("resume", () => {
      void runFork(
        Effect.gen(function* () {
          const lastStart = yield* Ref.get(lastCheckStartRef);
          const now = yield* Clock.currentTimeMillis;
          if (
            Option.isSome(lastStart) &&
            now - lastStart.value < Duration.toMillis(CHECK_INTERVAL)
          ) {
            return;
          }
          yield* autoCheck("resume");
        }),
      );
    });
    yield* logInfo("automatic updates configured", {
      autoCheck: updateAutoCheck,
      manualPackage,
    });
  }).pipe(Effect.withSpan("desktop.updates.configure"));

  const install = Effect.fn("desktop.updates.install")(function* (version: string) {
    const state = yield* Ref.get(stateRef);
    if (state.status !== "downloaded" || state.version !== version) {
      yield* logWarning("refused to install an update that is not the downloaded one", {
        requested: version,
        status: state.status,
        downloaded: state.status === "downloaded" ? state.version : null,
      });
      return false;
    }
    if (yield* Ref.getAndSet(desktopState.quitting, true)) {
      yield* logWarning("refused to install an update while the app quits", { version });
      return false;
    }
    yield* logInfo("installing update", { version });
    yield* requestDesktopShutdownAndWait(
      electronWindow.destroyAll.pipe(
        Effect.catchCause((cause) =>
          logError("failed to destroy windows before installing", { cause: String(cause) }),
        ),
      ),
    ).pipe(
      Effect.andThen(electronUpdater.quitAndInstall.pipe(Effect.timeout(INSTALL_QUIT_TIMEOUT))),
      Effect.catchTags({
        ElectronUpdaterInstallError: (error) =>
          logError(error.message, { version, cause: String(error.cause) }),
        TimeoutError: () => logError("the update installer did not quit the app", { version }),
      }),
      // The app has no backend or window left. On macOS nothing else will start it again; on
      // Windows the NSIS installer may already be running and would find the relaunched app.
      Effect.andThen(
        environment.platform === "darwin"
          ? logInfo("relaunching the current version", { version }).pipe(
              Effect.andThen(relaunchStoppedApp),
            )
          : electronApp.quit,
      ),
      Effect.provideContext(shutdownContext),
      Effect.forkDetach,
    );
    return true;
  });

  const moveToApplications = Effect.gen(function* () {
    const state = yield* Ref.get(stateRef);
    if (state.status !== "disabled" || state.reason !== "not-in-applications") return false;
    yield* logInfo("moving the app to the Applications folder");
    return yield* electronApp.moveToApplicationsFolder;
  }).pipe(
    Effect.catchTags({
      ElectronAppMoveError: (error) =>
        logError(error.message, { cause: String(error.cause) }).pipe(Effect.as(false)),
    }),
    Effect.withSpan("desktop.updates.moveToApplications"),
  );

  return DesktopUpdates.of({
    getState: Ref.get(stateRef),
    configure,
    check: runCheck("manual").pipe(Effect.andThen(Ref.get(stateRef))),
    checkInBackground: runCheckInBackground("manual").pipe(Effect.andThen(Ref.get(stateRef))),
    install,
    moveToApplications,
    setAutoCheck: Effect.fn("desktop.updates.setAutoCheck")(function* (enabled: boolean) {
      const { changed } = yield* settings.setUpdateAutoCheck(enabled);
      yield* setState((state) => Machine.withAutoCheck(state, enabled));
      if (changed && enabled) yield* runCheckInBackground("auto-check-enabled");
      return yield* Ref.get(stateRef);
    }),
  });
});

export const layer = Layer.effect(DesktopUpdates, make);
