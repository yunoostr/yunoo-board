import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import { LEGACY_DESKTOP_USER_DATA_DIRS } from "@yunoo/shared/legacyBrand";

export class DesktopUserDataInitializationError extends Schema.TaggedError<DesktopUserDataInitializationError>()(
  "DesktopUserDataInitializationError",
  {
    operation: Schema.Literals(["inspect", "read", "create-directory", "write", "copy"]),
    resourcePath: Schema.String,
    category: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message() {
    return `Could not initialize Electron user data during ${this.operation} at ${this.resourcePath} (${this.category}).`;
  }

  static fromFileSystem(
    cause: PlatformError.PlatformError,
    operation: DesktopUserDataInitializationError["operation"],
    resourcePath: string,
  ) {
    return new DesktopUserDataInitializationError({
      operation,
      resourcePath,
      category: cause.reason._tag,
      cause,
    });
  }
}

const COPIED_MARKER_FILE_NAME = "copied-from-renamed-profile";
// Caches rebuild themselves, and a Singleton lock would make the copy look like a running app.
const NOT_COPIED =
  /^(Singleton|lockfile$|(Code |GPU|Dawn\w*|GrShader|Shader|GPUPersistent)?Cache$)/;

/**
 * Copies the profile the app kept before the rename into `to` once, so its Local Storage and
 * IndexedDB (and the import markers they carry) follow the app. The old profile is kept.
 */
const copyRenamedUserData = Effect.fn("desktop.userData.copyRenamedUserData")(function* (input: {
  readonly from: string;
  readonly to: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const marker = path.join(input.to, COPIED_MARKER_FILE_NAME);
  const fail =
    (operation: DesktopUserDataInitializationError["operation"], resourcePath: string) =>
    (cause: PlatformError.PlatformError) =>
      DesktopUserDataInitializationError.fromFileSystem(cause, operation, resourcePath);
  if (yield* fs.exists(marker).pipe(Effect.mapError(fail("inspect", marker)))) return;
  if (!(yield* fs.exists(input.from).pipe(Effect.mapError(fail("inspect", input.from))))) return;
  yield* fs
    .makeDirectory(input.to, { recursive: true })
    .pipe(Effect.mapError(fail("create-directory", input.to)));
  for (const name of yield* fs
    .readDirectory(input.from)
    .pipe(Effect.mapError(fail("read", input.from)))) {
    if (NOT_COPIED.test(name)) continue;
    const source = path.join(input.from, name);
    yield* fs
      .copy(source, path.join(input.to, name), { overwrite: true, preserveTimestamps: true })
      .pipe(Effect.mapError(fail("copy", source)));
  }
  yield* fs.writeFileString(marker, input.from).pipe(Effect.mapError(fail("write", marker)));
});

export const resolveUserDataPath = Effect.fn("desktop.userData.resolveUserDataPath")(
  function* (input: {
    readonly appDataDirectory: string;
    readonly isDevelopment: boolean;
    readonly platform: NodeJS.Platform;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const names = input.isDevelopment
      ? {
          current: "yunoo-dev",
          renamed: LEGACY_DESKTOP_USER_DATA_DIRS.development,
          legacy: LEGACY_DESKTOP_USER_DATA_DIRS.v1Development,
        }
      : {
          current: "yunoo",
          renamed: LEGACY_DESKTOP_USER_DATA_DIRS.production,
          legacy: LEGACY_DESKTOP_USER_DATA_DIRS.v1Production,
        };
    const destinationPath = path.join(input.appDataDirectory, names.current);
    const legacyPath = path.join(input.appDataDirectory, names.legacy);
    const inspect = (resourcePath: string) =>
      fs
        .exists(resourcePath)
        .pipe(
          Effect.mapError((cause) =>
            DesktopUserDataInitializationError.fromFileSystem(cause, "inspect", resourcePath),
          ),
        );
    if (input.isDevelopment && (yield* inspect(legacyPath))) return legacyPath;
    yield* copyRenamedUserData({
      from: path.join(input.appDataDirectory, names.renamed),
      to: destinationPath,
    });
    if (input.isDevelopment) return destinationPath;
    // Chromium databases require their own profile for each running version.
    if (input.platform !== "win32") return destinationPath;
    const destinationState = path.join(destinationPath, "Local State");
    if (yield* inspect(destinationState)) return destinationPath;
    const legacyState = path.join(legacyPath, "Local State");
    const sourceState = (yield* inspect(legacyState))
      ? legacyState
      : path.join(input.appDataDirectory, LEGACY_DESKTOP_USER_DATA_DIRS.v1Unnamed, "Local State");
    if (!(yield* inspect(sourceState))) return destinationPath;
    // Windows safeStorage keys live here. Copy only these preferences, never locked databases.
    const state = yield* fs
      .readFileString(sourceState)
      .pipe(
        Effect.mapError((cause) =>
          DesktopUserDataInitializationError.fromFileSystem(cause, "read", sourceState),
        ),
      );
    yield* fs
      .makeDirectory(destinationPath, { recursive: true })
      .pipe(
        Effect.mapError((cause) =>
          DesktopUserDataInitializationError.fromFileSystem(
            cause,
            "create-directory",
            destinationPath,
          ),
        ),
      );
    yield* fs.writeFileString(destinationState, state, { flag: "wx" }).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "AlreadyExists",
        () => Effect.void,
      ),
      Effect.mapError((cause) =>
        DesktopUserDataInitializationError.fromFileSystem(cause, "write", destinationState),
      ),
    );
    return destinationPath;
  },
);

const GPU_CACHE_DIRECTORIES = [
  "GPUCache",
  "GrShaderCache",
  "ShaderCache",
  "DawnGraphiteCache",
  "DawnWebGPUCache",
  "GPUPersistentCache",
];

// Keyed on Electron, not Chromium: Electron patches ship Chromium backports under the same Chrome version.
export const clearStaleGpuCaches = Effect.fn("desktop.userData.clearStaleGpuCaches")(
  function* (input: { readonly userDataPath: string; readonly electronVersion: string }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const markerPath = path.join(input.userDataPath, "gpu-cache-electron-version");
    const cachedVersion = yield* fs.readFileString(markerPath).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.undefined,
      ),
    );
    if (cachedVersion?.trim() === input.electronVersion) return;
    for (const name of GPU_CACHE_DIRECTORIES) {
      yield* fs.remove(path.join(input.userDataPath, name), { recursive: true, force: true });
    }
    yield* fs.makeDirectory(input.userDataPath, { recursive: true });
    yield* fs.writeFileString(markerPath, input.electronVersion);
  },
  (effect, input) =>
    effect.pipe(
      Effect.catch((error) =>
        Effect.logWarning("could not clear stale GPU caches", {
          userDataPath: input.userDataPath,
          electronVersion: input.electronVersion,
          error: error.message,
        }),
      ),
    ),
);
