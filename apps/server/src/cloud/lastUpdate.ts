import { ServerLastUpdate } from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

const decodeLastUpdate = Schema.decodeUnknownEffect(Schema.fromJsonString(ServerLastUpdate));
const encodeLastUpdate = Schema.encodeEffect(Schema.fromJsonString(ServerLastUpdate));

const lastUpdatePath = (path: Path.Path, baseDir: string) =>
  path.join(baseDir, "runtime", "last-update.json");

export const readLastUpdate = Effect.fn("cloud.last_update.read")(function* (baseDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* fs.readFileString(lastUpdatePath(path, baseDir)).pipe(
    Effect.flatMap(decodeLastUpdate),
    Effect.orElseSucceed(() => null),
  );
});

export const writeLastUpdate = Effect.fn("cloud.last_update.write")(function* (
  baseDir: string,
  update: Omit<ServerLastUpdate, "at">,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const at = DateTime.formatIso(yield* DateTime.now);
  const file = lastUpdatePath(path, baseDir);
  yield* fs.makeDirectory(path.dirname(file), { recursive: true });
  yield* fs.writeFileString(file, `${yield* encodeLastUpdate({ ...update, at })}\n`);
});
