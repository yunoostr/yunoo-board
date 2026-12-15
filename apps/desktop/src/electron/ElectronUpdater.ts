import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import { autoUpdater as squirrelMac } from "electron";
import {
  autoUpdater,
  MacUpdater,
  type ProgressInfo,
  type UpdateCheckResult,
  type UpdateDownloadedEvent,
  type UpdateInfo,
} from "electron-updater";

export interface ElectronUpdaterLogger {
  readonly info: (message: string) => void;
  readonly warn: (message: string) => void;
  readonly error: (message: string) => void;
  readonly debug: (message: string) => void;
}

export interface ElectronUpdaterOptions {
  readonly autoDownload: boolean;
  readonly autoInstallOnAppQuit: boolean;
  readonly allowPrerelease: boolean;
  readonly allowDowngrade: boolean;
  readonly logger: ElectronUpdaterLogger;
}

export type ElectronUpdaterEvent =
  | { readonly type: "update-available"; readonly version: string }
  | { readonly type: "update-not-available" }
  | { readonly type: "download-progress"; readonly percent: number }
  | {
      readonly type: "update-downloaded";
      readonly version: string;
      readonly file: string;
      /** Bytes this download fetched: the changed blocks of a differential one, 0 from the cache. */
      readonly fetchedBytes: number;
    }
  | { readonly type: "error"; readonly message: string };

export interface ElectronUpdaterCheckOptions {
  /** A version Squirrel.Mac refused: the check reports it refused again without downloading it. */
  readonly skipVersion: string | null;
  /**
   * The version Squirrel.Mac already holds. The check does not download it again: Squirrel.Mac may
   * never fetch the same zip twice, and its download promise would then never settle.
   */
  readonly stagedVersion: string | null;
}

export interface ElectronUpdaterDownload {
  readonly version: string;
  readonly releaseNotes: string | null;
}

export class ElectronUpdaterCheckError extends Schema.TaggedError<ElectronUpdaterCheckError>()(
  "ElectronUpdaterCheckError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Electron updater failed to check for or download an update.";
  }
}

export class ElectronUpdaterInstallError extends Schema.TaggedError<ElectronUpdaterInstallError>()(
  "ElectronUpdaterInstallError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Electron updater failed to quit and install the update.";
  }
}

export class ElectronUpdaterRefusedError extends Schema.TaggedError<ElectronUpdaterRefusedError>()(
  "ElectronUpdaterRefusedError",
  { version: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return "macOS refused to install the update.";
  }
}

export class ElectronUpdater extends Context.Service<
  ElectronUpdater,
  {
    readonly setOptions: (options: ElectronUpdaterOptions) => Effect.Effect<void>;
    /** Replaces the feed of app-update.yml with a generic one, as the local mock feed serves. */
    readonly setGenericFeedUrl: (url: string) => Effect.Effect<void>;
    /**
     * Checks, then waits for the download that `autoDownload` starts. The download comes from the
     * check result, not from the `update-downloaded` event, which is emitted on its own schedule.
     */
    readonly checkForUpdates: (
      options: ElectronUpdaterCheckOptions,
    ) => Effect.Effect<
      Option.Option<ElectronUpdaterDownload>,
      ElectronUpdaterCheckError | ElectronUpdaterRefusedError
    >;
    /** Never succeeds: the app quits, or the install fails. */
    readonly quitAndInstall: Effect.Effect<never, ElectronUpdaterInstallError>;
    /** Hides an APPIMAGE this app does not run from: AppImageUpdater would replace that file. */
    readonly forgetAppImage: Effect.Effect<void>;
    readonly onEvent: (
      listener: (event: ElectronUpdaterEvent) => void,
    ) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@yunoo/desktop/electron/ElectronUpdater") {}

const firstLine = (message: string) => (message.split(/\r?\n/, 1)[0] ?? "").slice(0, 500);

const releaseNotesText = (notes: UpdateInfo["releaseNotes"]): string | null =>
  typeof notes === "string"
    ? notes
    : Array.isArray(notes)
      ? notes.flatMap((note) => (note.note ? [note.note] : [])).join("\n\n") || null
      : null;

const listen = (listener: (event: ElectronUpdaterEvent) => void) => {
  let fetchedBytes = 0;
  const onAvailable = (info: UpdateInfo) => {
    fetchedBytes = 0;
    listener({ type: "update-available", version: info.version });
  };
  const onNotAvailable = () => listener({ type: "update-not-available" });
  const onProgress = (info: ProgressInfo) => {
    fetchedBytes = info.transferred;
    listener({ type: "download-progress", percent: info.percent });
  };
  const onDownloaded = (info: UpdateDownloadedEvent) =>
    listener({
      type: "update-downloaded",
      version: info.version,
      file: info.downloadedFile,
      fetchedBytes,
    });
  const onError = (error: Error) => listener({ type: "error", message: firstLine(error.message) });
  autoUpdater.on("update-available", onAvailable);
  autoUpdater.on("update-not-available", onNotAvailable);
  autoUpdater.on("download-progress", onProgress);
  autoUpdater.on("update-downloaded", onDownloaded);
  autoUpdater.on("error", onError);
  return () => {
    autoUpdater.off("update-available", onAvailable);
    autoUpdater.off("update-not-available", onNotAvailable);
    autoUpdater.off("download-progress", onProgress);
    autoUpdater.off("update-downloaded", onDownloaded);
    autoUpdater.off("error", onError);
  };
};

export const SQUIRREL_ANSWER_TIMEOUT = Duration.minutes(2);

type SquirrelEvents = Pick<NodeJS.EventEmitter, "once" | "off">;

export type SquirrelAnswer =
  | { readonly _tag: "accepted" }
  | { readonly _tag: "refused"; readonly error: Error };

// MacUpdater hands the download to Squirrel.Mac, which checks its signature against the running
// app and only then emits update-downloaded; until then MacUpdater.quitAndInstall waits for it.
export const watchSquirrel = (squirrel: SquirrelEvents) => {
  let stop: () => void = () => undefined;
  const answer = new Promise<SquirrelAnswer>((resolve) => {
    const onAccepted = () => {
      stop();
      resolve({ _tag: "accepted" });
    };
    const onRefused = (error: Error) => {
      stop();
      resolve({ _tag: "refused", error });
    };
    squirrel.once("update-downloaded", onAccepted);
    squirrel.once("error", onRefused);
    stop = () => {
      squirrel.off("update-downloaded", onAccepted);
      squirrel.off("error", onRefused);
    };
  });
  return { answer, stop };
};

export const awaitSquirrel = Effect.fnUntraced(function* (
  answer: Promise<SquirrelAnswer>,
  version: string,
) {
  const result = yield* Effect.promise(() => answer).pipe(
    Effect.timeoutOption(SQUIRREL_ANSWER_TIMEOUT),
  );
  if (Option.isNone(result)) {
    return yield* new ElectronUpdaterCheckError({ cause: "Squirrel.Mac did not answer in time." });
  }
  if (result.value._tag === "refused") {
    return yield* new ElectronUpdaterRefusedError({ version, cause: result.value.error });
  }
});

// MacUpdater emits update-downloaded, then its download waits for Squirrel.Mac to fetch the zip
// (MacUpdater.updateDownloaded), which one holding an update may never do. Until it settles,
// downloadUpdate returns that same download (AppUpdater.downloadUpdate, electron-updater 6.8.11),
// so after a timeout no check can download until the app restarts.
let handOffUnanswered = false;

const watchHandOff = () => {
  let stop: () => void = () => undefined;
  const handedOff = new Promise<void>((resolve) => {
    const onDownloaded = () => resolve();
    autoUpdater.once("update-downloaded", onDownloaded);
    stop = () => void autoUpdater.off("update-downloaded", onDownloaded);
  });
  return {
    timeout: Effect.promise(() => handedOff).pipe(
      Effect.andThen(Effect.sleep(SQUIRREL_ANSWER_TIMEOUT)),
      Effect.andThen(
        Effect.sync(() => {
          handOffUnanswered = true;
        }),
      ),
      Effect.andThen(
        Effect.fail(
          new ElectronUpdaterCheckError({
            cause: "Squirrel.Mac did not fetch the update in time.",
          }),
        ),
      ),
    ),
    stop: () => stop(),
  };
};

// autoDownload is read when the check result is built, so it stays off until the check returns.
const checkHoldingDownload = async (holdDownload: boolean) => {
  const autoDownload = autoUpdater.autoDownload;
  if (holdDownload) autoUpdater.autoDownload = false;
  try {
    const result: UpdateCheckResult | null = await autoUpdater.checkForUpdates();
    return { autoDownload, result };
  } finally {
    autoUpdater.autoDownload = autoDownload;
  }
};

const forgetAppImage = () => {
  delete process.env.APPIMAGE;
};

/** @public */
export const make = ElectronUpdater.of({
  setOptions: Effect.fn("ElectronUpdater.setOptions")(function* (options) {
    yield* Effect.sync(() => {
      autoUpdater.autoDownload = options.autoDownload;
      autoUpdater.autoInstallOnAppQuit = options.autoInstallOnAppQuit;
      autoUpdater.allowPrerelease = options.allowPrerelease;
      autoUpdater.allowDowngrade = options.allowDowngrade;
      autoUpdater.logger = options.logger;
    });
  }),
  setGenericFeedUrl: Effect.fn("ElectronUpdater.setGenericFeedUrl")(function* (url) {
    yield* Effect.sync(() => {
      // Single ranges, as the GitHub provider asks for; the mock server serves no multipart ranges.
      autoUpdater.setFeedURL({ provider: "generic", url, useMultipleRangeRequest: false });
    });
  }),
  checkForUpdates: Effect.fn("ElectronUpdater.checkForUpdates")(function* ({
    skipVersion,
    stagedVersion,
  }) {
    if (handOffUnanswered) {
      return yield* new ElectronUpdaterCheckError({
        cause: "Squirrel.Mac did not fetch the last update; the app checks again after a restart.",
      });
    }
    // MacUpdater only hands the download to Squirrel.Mac when autoInstallOnAppQuit is on. Once it
    // holds an update, it may not answer a second hand-off.
    const squirrel =
      stagedVersion === null &&
      autoUpdater instanceof MacUpdater &&
      autoUpdater.autoInstallOnAppQuit
        ? yield* Effect.acquireRelease(
            Effect.sync(() => watchSquirrel(squirrelMac)),
            (watch) => Effect.sync(watch.stop),
          )
        : null;
    const handOff =
      stagedVersion === null
        ? null
        : yield* Effect.acquireRelease(Effect.sync(watchHandOff), (watch) =>
            Effect.sync(watch.stop),
          );
    const { autoDownload, result } = yield* Effect.tryPromise({
      try: () => checkHoldingDownload(skipVersion !== null || stagedVersion !== null),
      catch: (cause) => new ElectronUpdaterCheckError({ cause }),
    });
    if (!autoDownload || !result?.isUpdateAvailable) return Option.none<ElectronUpdaterDownload>();
    const version = result.updateInfo.version;
    if (version === stagedVersion) return Option.none<ElectronUpdaterDownload>();
    if (version === skipVersion) {
      return yield* new ElectronUpdaterRefusedError({
        version,
        cause: "Squirrel.Mac already refused this version.",
      });
    }
    const download = Effect.tryPromise({
      try: () => result.downloadPromise ?? autoUpdater.downloadUpdate(),
      catch: (cause) => new ElectronUpdaterCheckError({ cause }),
    });
    yield* handOff === null ? download : Effect.raceFirst(download, handOff.timeout);
    if (squirrel !== null) yield* awaitSquirrel(squirrel.answer, version);
    return Option.some<ElectronUpdaterDownload>({
      version,
      releaseNotes: releaseNotesText(result.updateInfo.releaseNotes),
    });
  }, Effect.scoped),
  quitAndInstall: Effect.callback<never, ElectronUpdaterInstallError>((resume) => {
    const onError = (cause: Error) =>
      resume(Effect.fail(new ElectronUpdaterInstallError({ cause })));
    autoUpdater.once("error", onError);
    try {
      autoUpdater.quitAndInstall(true, true);
    } catch (cause) {
      resume(Effect.fail(new ElectronUpdaterInstallError({ cause })));
    }
    return Effect.sync(() => void autoUpdater.off("error", onError));
  }),
  forgetAppImage: Effect.sync(forgetAppImage),
  onEvent: Effect.fn("ElectronUpdater.onEvent")(function* (listener) {
    yield* Effect.acquireRelease(
      Effect.sync(() => listen(listener)),
      (stop) => Effect.sync(stop),
    );
  }),
});

export const layer = Layer.succeed(ElectronUpdater, make);
