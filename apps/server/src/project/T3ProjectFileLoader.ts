import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import {
  LEGACY_T3_PROJECT_FILE_NAME,
  T3_PROJECT_FILE_NAME,
  type T3ProjectFile,
} from "@yunoo/contracts";
import { T3ProjectFileFromJson } from "@yunoo/shared/t3ProjectFile";

import { warnLegacyProjectFile } from "./legacyProjectFile.ts";

const decodeT3ProjectFileJson = Schema.decodeEffect(T3ProjectFileFromJson);

export class T3ProjectFileLoadError extends Schema.TaggedError<T3ProjectFileLoadError>()(
  "T3ProjectFileLoadError",
  {
    operation: Schema.Literals(["read", "decode"]),
    workspaceRoot: Schema.String,
    filePath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} the project file at ${this.filePath}.`;
  }
}

export class T3ProjectFileLoader extends Context.Service<
  T3ProjectFileLoader,
  {
    /** Never fails; missing/unreadable/invalid files return none, with warnings for invalid files. */
    readonly load: (workspaceRoot: string) => Effect.Effect<Option.Option<T3ProjectFile>>;
  }
>()("yunoo/project/T3ProjectFileLoader") {}

const logT3ProjectFileLoadError = (error: T3ProjectFileLoadError) =>
  Effect.logWarning(error).pipe(
    Effect.annotateLogs({
      operation: error.operation,
      workspaceRoot: error.workspaceRoot,
      filePath: error.filePath,
      errorTag: error._tag,
    }),
  );

/** @public */
export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const load: T3ProjectFileLoader["Service"]["load"] = Effect.fn("T3ProjectFileLoader.load")(
    function* (workspaceRoot) {
      const readNamed = (name: string) => {
        const filePath = path.join(workspaceRoot, name);
        return fileSystem.readFileString(filePath).pipe(
          Effect.map((value) => ({ value, filePath })),
          Effect.asSome,
          Effect.catchTags({
            PlatformError: (error) =>
              error.reason._tag === "NotFound"
                ? Effect.succeed(Option.none<{ value: string; filePath: string }>())
                : logT3ProjectFileLoadError(
                    new T3ProjectFileLoadError({
                      operation: "read",
                      workspaceRoot,
                      filePath,
                      cause: error,
                    }),
                  ).pipe(Effect.as(Option.none<{ value: string; filePath: string }>())),
          }),
        );
      };
      let raw = yield* readNamed(T3_PROJECT_FILE_NAME);
      if (Option.isNone(raw)) {
        raw = yield* readNamed(LEGACY_T3_PROJECT_FILE_NAME);
        if (Option.isSome(raw)) yield* warnLegacyProjectFile(workspaceRoot);
      }
      if (Option.isNone(raw)) {
        return Option.none<T3ProjectFile>();
      }
      const { filePath } = raw.value;
      return yield* decodeT3ProjectFileJson(raw.value.value).pipe(
        Effect.asSome,
        Effect.catchTags({
          SchemaError: (error) =>
            logT3ProjectFileLoadError(
              new T3ProjectFileLoadError({
                operation: "decode",
                workspaceRoot,
                filePath,
                cause: error,
              }),
            ).pipe(Effect.as(Option.none<T3ProjectFile>())),
        }),
      );
    },
  );

  return T3ProjectFileLoader.of({ load });
});

export const layer = Layer.effect(T3ProjectFileLoader, make);
