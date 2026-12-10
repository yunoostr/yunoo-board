import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";

import { readChromiumLocalStorage } from "./chromiumLocalStorage.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";

/** Reads the V1 profile and the pre-rename origin of this profile without opening them in Chromium. */
export class DesktopLegacyLocalStorage extends Context.Service<
  DesktopLegacyLocalStorage,
  {
    readonly load: (userDataPath: string) => Effect.Effect<void>;
    readonly take: Effect.Effect<Option.Option<Readonly<Record<string, string>>>>;
    readonly complete: Effect.Effect<void>;
  }
>()("@yunoo/desktop/app/DesktopLegacyLocalStorage") {}

const V1_MARKER_FILE_NAME = "v1-local-storage-imported";
const ORIGIN_MARKER_FILE_NAME = "t3code-origin-local-storage-imported";
const V1_PROFILE_NAMES = ["T3 Code (Alpha)", "t3code"];
// The renderer origin before the desktop scheme became yunoo://; Local Storage is keyed by origin.
const LEGACY_ORIGIN = "t3code://app";

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const items = yield* Ref.make(Option.none<Readonly<Record<string, string>>>());
  const markerPaths = yield* Ref.make<ReadonlyArray<string>>([]);

  /** Newest file mtime in a directory; appending to a log leaves the directory's own mtime alone. */
  const newestFileMtime = Effect.fn("DesktopLegacyLocalStorage.newestFileMtime")(
    function* (directory: string) {
      let newest = 0;
      for (const name of yield* fs.readDirectory(directory)) {
        const info = yield* fs.stat(path.join(directory, name)).pipe(Effect.option);
        if (Option.isNone(info)) continue;
        const mtime = Option.match(info.value.mtime, {
          onNone: () => 0,
          onSome: (date) => date.getTime(),
        });
        newest = Math.max(newest, mtime);
      }
      return newest;
    },
    (effect, _directory) => effect.pipe(Effect.option),
  );

  const findV1LocalStorage = Effect.gen(function* () {
    let newest: { readonly directory: string; readonly mtime: number } | null = null;
    for (const name of V1_PROFILE_NAMES) {
      const directory = path.join(environment.appDataDirectory, name, "Local Storage", "leveldb");
      const mtime = yield* newestFileMtime(directory);
      if (Option.isNone(mtime)) continue;
      if (newest === null || mtime.value > newest.mtime) newest = { directory, mtime: mtime.value };
    }
    return newest?.directory ?? null;
  });

  const writeMarkers = (markers: ReadonlyArray<string>) =>
    Effect.forEach(
      markers,
      (marker) =>
        fs
          .writeFileString(marker, "")
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning("Could not record the legacy Local Storage import", error),
            ),
          ),
      { discard: true },
    );

  const writePendingMarkers = Effect.gen(function* () {
    yield* writeMarkers(yield* Ref.get(markerPaths));
    yield* Ref.set(markerPaths, []);
  });

  const load = Effect.fn("desktop.legacyLocalStorage.load")(function* (userDataPath: string) {
    if (environment.isDevelopment) return;
    const sources = [
      {
        label: "V1",
        marker: path.join(userDataPath, V1_MARKER_FILE_NAME),
        find: findV1LocalStorage,
      },
      {
        label: "pre-rename origin",
        marker: path.join(userDataPath, ORIGIN_MARKER_FILE_NAME),
        find: Effect.gen(function* () {
          const directory = path.join(userDataPath, "Local Storage", "leveldb");
          return Option.isSome(yield* newestFileMtime(directory)) ? directory : null;
        }),
      },
    ];
    const imported: Array<ReadonlyMap<string, string>> = [];
    const pending: Array<string> = [];
    for (const source of sources) {
      if (yield* fs.exists(source.marker).pipe(Effect.orElseSucceed(() => true))) continue;
      const directory = yield* source.find;
      if (directory === null) {
        yield* writeMarkers([source.marker]);
        continue;
      }
      const read = yield* readChromiumLocalStorage(directory, LEGACY_ORIGIN).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.tapError((error) =>
          Effect.logWarning(
            `Could not read ${source.label} Local Storage; will retry next launch`,
            error,
          ),
        ),
        Effect.option,
      );
      if (Option.isNone(read)) continue;
      yield* Effect.logInfo(`${source.label} Local Storage ready to import`, {
        directory,
        keys: read.value.size,
      });
      imported.push(read.value);
      pending.push(source.marker);
    }
    if (pending.length === 0) return;
    // Sources run oldest first: the profile's own earlier origin wins a key V1 also holds.
    const merged = new Map<string, string>();
    for (const entries of imported) for (const [key, value] of entries) merged.set(key, value);
    yield* Ref.set(markerPaths, pending);
    yield* Ref.set(items, Option.some(Object.fromEntries(merged)));
  });

  return DesktopLegacyLocalStorage.of({
    load,
    take: Ref.getAndSet(items, Option.none()),
    complete: writePendingMarkers,
  });
});

export const layer = Layer.effect(DesktopLegacyLocalStorage, make);
