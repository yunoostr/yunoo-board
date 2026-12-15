import * as Context from "effect/Context";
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
  { cause: Schema.Defect() },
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
    readonly checkForUpdates: Effect.Effect<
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

const isRefusedError = Schema.is(ElectronUpdaterRefusedError);

type SquirrelEvents = Pick<NodeJS.EventEmitter, "once" | "off">;

// MacUpdater hands the download to Squirrel.Mac, which checks its signature against the running
// app and only then emits update-downloaded; until then MacUpdater.quitAndInstall waits for it.
export const watchSquirrel = (squirrel: SquirrelEvents) => {
  let stop: () => void = () => undefined;
  const ready = new Promise<void>((resolve, reject) => {
    const onReady = () => {
      stop();
      resolve();
    };
    const onError = (error: Error) => {
      stop();
      reject(new ElectronUpdaterRefusedError({ cause: error }));
    };
    squirrel.once("update-downloaded", onReady);
    squirrel.once("error", onError);
    stop = () => {
      squirrel.off("update-downloaded", onReady);
      squirrel.off("error", onError);
    };
  });
  ready.catch(() => undefined);
  return { ready, stop };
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
  checkForUpdates: Effect.tryPromise({
    try: async () => {
      // MacUpdater only hands the download to Squirrel.Mac when autoInstallOnAppQuit is on.
      const squirrel =
        autoUpdater instanceof MacUpdater && autoUpdater.autoInstallOnAppQuit
          ? watchSquirrel(squirrelMac)
          : null;
      try {
        const result = await autoUpdater.checkForUpdates();
        if (!result?.downloadPromise) return Option.none<ElectronUpdaterDownload>();
        await result.downloadPromise;
        await squirrel?.ready;
        return Option.some<ElectronUpdaterDownload>({
          version: result.updateInfo.version,
          releaseNotes: releaseNotesText(result.updateInfo.releaseNotes),
        });
      } finally {
        squirrel?.stop();
      }
    },
    catch: (cause) => (isRefusedError(cause) ? cause : new ElectronUpdaterCheckError({ cause })),
  }),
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
