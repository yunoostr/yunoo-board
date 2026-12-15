import * as NodeServices from "@effect/platform-node/NodeServices";
import { DesktopUpdateStateSchema, type DesktopUpdateState } from "@yunoo/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import { ChildProcessSpawner } from "effect/process";

import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopShutdown from "../app/DesktopShutdown.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronPowerMonitor from "../electron/ElectronPowerMonitor.ts";
import * as ElectronUpdater from "../electron/ElectronUpdater.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as IpcChannels from "../ipc/channels.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import * as DesktopUpdates from "./DesktopUpdates.ts";
import { LocalUpdateFeedBuild } from "./LocalUpdateFeedBuild.ts";

const decodeState = Schema.decodeUnknownSync(DesktopUpdateStateSchema);

/** What the feed answers to one check: the events electron-updater emits, then success or failure. */
export interface FeedAnswer {
  readonly events: ReadonlyArray<ElectronUpdater.ElectronUpdaterEvent>;
  /** What the check result carries once the download has finished. */
  readonly downloaded?: ElectronUpdater.ElectronUpdaterDownload;
  readonly fails?: boolean;
  /** Squirrel.Mac refuses this version. */
  readonly refused?: string;
  /** Holds the check open until this effect completes. */
  readonly hold?: Effect.Effect<void>;
}

export const NEWER: FeedAnswer = {
  events: [
    { type: "update-available", version: "0.3.1" },
    { type: "download-progress", percent: 42.7 },
    { type: "download-progress", percent: 100 },
    { type: "update-downloaded", version: "0.3.1", file: "/cache/installer.exe", fetchedBytes: 1 },
  ],
  downloaded: { version: "0.3.1", releaseNotes: "<p>Fixes</p>" },
};
export const UP_TO_DATE: FeedAnswer = { events: [{ type: "update-not-available" }] };
export const OFFLINE: FeedAnswer = {
  events: [{ type: "error", message: "net::ERR_INTERNET_DISCONNECTED" }],
  fails: true,
};

export interface UpdatesHarnessOptions {
  readonly isPackaged?: boolean;
  readonly hasAppUpdateYml?: boolean;
  readonly autoCheck?: boolean;
  readonly env?: Record<string, string>;
  readonly answers?: ReadonlyArray<FeedAnswer>;
  readonly quitAndInstallFails?: boolean;
  readonly localFeedBuild?: boolean;
  /** Where the packaged yunoo.app runs from; /Applications by default. */
  readonly bundlePath?: string;
  /** Paths the user cannot write to. */
  readonly readOnlyPaths?: ReadonlyArray<string>;
  /** What `codesign --display --verbose=2` prints for the bundle. */
  readonly codesignOutput?: string;
  readonly moveFails?: boolean;
  readonly platform?: NodeJS.Platform;
  /** Content of resources/package-type; absent when undefined. */
  readonly packageType?: string;
  /** Linux resources folder; /opt/Yunoo/resources, where the .deb installs, by default. */
  readonly linuxResourcesPath?: string;
  /** Device of each path `stat` sees; other paths are on device 1. */
  readonly devices?: Readonly<Record<string, bigint>>;
}

const DEVELOPER_ID_SIGNATURE = [
  "Identifier=dev.yunoo.app",
  "Authority=Developer ID Application: Example (ABCDE12345)",
  "Authority=Developer ID Certification Authority",
  "Authority=Apple Root CA",
  "TeamIdentifier=ABCDE12345",
].join("\n");

const notFound = (method: string, path: string) =>
  PlatformError.systemError({
    _tag: "NotFound",
    module: "FileSystem",
    method,
    pathOrDescriptor: path,
  });

export function makeHarness(options: UpdatesHarnessOptions = {}) {
  const answers = [...(options.answers ?? [])];
  const sentStates: DesktopUpdateState[] = [];
  const options_: ElectronUpdater.ElectronUpdaterOptions[] = [];
  const checkOptions: ElectronUpdater.ElectronUpdaterCheckOptions[] = [];
  const feedUrls: string[] = [];
  const steps: string[] = [];
  const commands: string[] = [];
  const bundlePath = options.bundlePath ?? "/Applications/yunoo.app";
  const resourcesPath =
    options.platform === "linux"
      ? (options.linuxResourcesPath ?? "/opt/Yunoo/resources")
      : `${bundlePath}/Contents/Resources`;
  const readOnlyPaths = new Set(options.readOnlyPaths ?? []);
  let checkCount = 0;
  let listener: ((event: ElectronUpdater.ElectronUpdaterEvent) => void) | undefined;
  let resume: (() => void) | undefined;

  const layerUpdater = Layer.succeed(ElectronUpdater.ElectronUpdater, {
    setOptions: (value) => Effect.sync(() => void options_.push(value)),
    setGenericFeedUrl: (url) => Effect.sync(() => void feedUrls.push(url)),
    checkForUpdates: Effect.fn("checkForUpdates")(function* (checkOption) {
      checkCount += 1;
      checkOptions.push(checkOption);
      const answer = answers.shift() ?? UP_TO_DATE;
      for (const event of answer.events) listener?.(event);
      if (answer.hold) yield* answer.hold;
      if (answer.fails) {
        return yield* new ElectronUpdater.ElectronUpdaterCheckError({ cause: "offline" });
      }
      if (answer.refused !== undefined) {
        return yield* new ElectronUpdater.ElectronUpdaterRefusedError({
          version: answer.refused,
          cause: "code failed to satisfy specified code requirement(s)",
        });
      }
      return Option.fromNullishOr(answer.downloaded);
    }),
    forgetAppImage: Effect.sync(() => void steps.push("forgetAppImage")),
    quitAndInstall: Effect.suspend(() => {
      steps.push("quitAndInstall");
      return options.quitAndInstallFails
        ? Effect.fail(new ElectronUpdater.ElectronUpdaterInstallError({ cause: "boom" }))
        : Effect.never;
    }),
    onEvent: (next) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          listener = next;
        }),
        () =>
          Effect.sync(() => {
            listener = undefined;
          }),
      ),
  } satisfies ElectronUpdater.ElectronUpdater["Service"]);

  const layerElectron = Layer.mergeAll(
    Layer.mock(ElectronPowerMonitor.ElectronPowerMonitor, {
      onSimpleEvent: (_event, next) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            resume = next;
          }),
          () =>
            Effect.sync(() => {
              resume = undefined;
            }),
        ),
    }),
    // Any other ElectronWindow call, such as opening a window, dies.
    Layer.mock(ElectronWindow.ElectronWindow, {
      sendAll: (channel, state) =>
        Effect.sync(() => {
          if (channel === IpcChannels.UPDATE_STATE_CHANNEL) sentStates.push(decodeState(state));
        }),
      destroyAll: Effect.sync(() => void steps.push("destroyAll")),
    }),
    Layer.mock(ElectronApp.ElectronApp, {
      quit: Effect.sync(() => void steps.push("quit")),
      relaunch: () => Effect.sync(() => void steps.push("relaunch")),
      exit: (code) => Effect.sync(() => void steps.push(`exit ${code}`)),
      moveToApplicationsFolder: Effect.suspend(() => {
        steps.push("moveToApplicationsFolder");
        return options.moveFails
          ? Effect.fail(new ElectronApp.ElectronAppMoveError({ cause: "EACCES" }))
          : Effect.succeed(true);
      }),
    }),
    Layer.mock(ChildProcessSpawner.ChildProcessSpawner, {
      string: (command) =>
        Effect.sync(() => {
          commands.push(
            command._tag === "StandardCommand"
              ? [command.command, ...command.args].join(" ")
              : command._tag,
          );
          return options.codesignOutput ?? DEVELOPER_ID_SIGNATURE;
        }),
    }),
    Layer.mock(DesktopWindow.DesktopWindow, {
      flushMainWindowBounds: Effect.sync(() => void steps.push("flushMainWindowBounds")),
    }),
  );

  const env = { YUNOO_HOME: `/tmp/yunoo-desktop-updates-test-${process.pid}`, ...options.env };
  const layerEnvironment = DesktopEnvironment.layer({
    dirname: "/repo/apps/desktop/src",
    homeDirectory: `/tmp/yunoo-desktop-updates-home-${process.pid}`,
    platform: options.platform ?? "darwin",
    processArch: options.platform === "linux" ? "x64" : "arm64",
    appVersion: "0.3.0",
    appPath: "/repo",
    isPackaged: options.isPackaged ?? true,
    resourcesPath,
    runningUnderArm64Translation: false,
  }).pipe(Layer.provide(Layer.mergeAll(NodeServices.layer, DesktopConfig.layerTest(env))));

  const layerFileSystem = FileSystem.layerNoop({
    exists: (path) =>
      Effect.succeed(
        path === `${resourcesPath}/app-update.yml` && (options.hasAppUpdateYml ?? true),
      ),
    access: (path) =>
      readOnlyPaths.has(path)
        ? Effect.fail(
            PlatformError.systemError({
              _tag: "PermissionDenied",
              module: "FileSystem",
              method: "access",
              pathOrDescriptor: path,
            }),
          )
        : Effect.void,
    stat: (path) =>
      Effect.succeed({
        type: "File",
        mtime: Option.none(),
        atime: Option.none(),
        birthtime: Option.none(),
        dev: options.devices?.[path] ?? 1n,
        ino: Option.none(),
        mode: 0o755,
        nlink: Option.none(),
        uid: Option.none(),
        gid: Option.none(),
        rdev: Option.none(),
        size: ByteSize.bytes(0),
        blksize: Option.none(),
        blocks: Option.none(),
      }),
    readFileString: (path) =>
      path === `${resourcesPath}/package-type` && options.packageType !== undefined
        ? Effect.succeed(options.packageType)
        : Effect.fail(notFound("readFileString", path)),
  });

  const layer = DesktopUpdates.layer.pipe(
    Layer.provide(Layer.succeed(LocalUpdateFeedBuild, options.localFeedBuild ?? false)),
    Layer.provide(layerFileSystem),
    Layer.provideMerge(layerUpdater),
    Layer.provideMerge(layerElectron),
    Layer.provideMerge(DesktopShutdown.layer),
    Layer.provideMerge(DesktopState.layer),
    Layer.provideMerge(
      DesktopAppSettings.layerTest({
        ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
        updateAutoCheck: options.autoCheck ?? true,
      }),
    ),
    Layer.provideMerge(DesktopConfig.layerTest(env)),
    Layer.provideMerge(layerEnvironment),
  );

  return {
    layer,
    sentStates,
    statuses: () => sentStates.map((state) => state.status),
    updaterOptions: options_,
    checkOptions,
    feedUrls,
    steps,
    commands,
    checkCount: () => checkCount,
    resume: () => resume?.(),
  };
}
