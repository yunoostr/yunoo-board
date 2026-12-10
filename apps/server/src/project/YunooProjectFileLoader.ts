import { LEGACY_PROJECT_FILE_NAME } from "@yunoo/shared/legacyBrand";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { YUNOO_PROJECT_FILE_NAME, type YunooProjectFile } from "@yunoo/contracts";
import { YunooProjectFileFromJson } from "@yunoo/shared/yunooProjectFile";

import { warnLegacyProjectFile } from "./legacyProjectFile.ts";

const decodeYunooProjectFileJson = Schema.decodeEffect(YunooProjectFileFromJson);

export class YunooProjectFileLoadError extends Schema.TaggedError<YunooProjectFileLoadError>()(
  "YunooProjectFileLoadError",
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

export class YunooProjectFileLoader extends Context.Service<
  YunooProjectFileLoader,
  {
    /** Never fails; missing/unreadable/invalid files return none, with warnings for invalid files. */
    readonly load: (workspaceRoot: string) => Effect.Effect<Option.Option<YunooProjectFile>>;
  }
>()("yunoo/project/YunooProjectFileLoader") {}

const logYunooProjectFileLoadError = (error: YunooProjectFileLoadError) =>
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

  const load: YunooProjectFileLoader["Service"]["load"] = Effect.fn("YunooProjectFileLoader.load")(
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
                : logYunooProjectFileLoadError(
                    new YunooProjectFileLoadError({
                      operation: "read",
                      workspaceRoot,
                      filePath,
                      cause: error,
                    }),
                  ).pipe(Effect.as(Option.none<{ value: string; filePath: string }>())),
          }),
        );
      };
      let raw = yield* readNamed(YUNOO_PROJECT_FILE_NAME);
      if (Option.isNone(raw)) {
        raw = yield* readNamed(LEGACY_PROJECT_FILE_NAME);
        if (Option.isSome(raw)) yield* warnLegacyProjectFile(workspaceRoot);
      }
      if (Option.isNone(raw)) {
        return Option.none<YunooProjectFile>();
      }
      const { filePath } = raw.value;
      return yield* decodeYunooProjectFileJson(raw.value.value).pipe(
        Effect.asSome,
        Effect.catchTags({
          SchemaError: (error) =>
            logYunooProjectFileLoadError(
              new YunooProjectFileLoadError({
                operation: "decode",
                workspaceRoot,
                filePath,
                cause: error,
              }),
            ).pipe(Effect.as(Option.none<YunooProjectFile>())),
        }),
      );
    },
  );

  return YunooProjectFileLoader.of({ load });
});

export const layer = Layer.effect(YunooProjectFileLoader, make);
