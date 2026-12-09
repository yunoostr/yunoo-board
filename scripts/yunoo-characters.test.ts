import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { yunooCharacterFiles } from "./yunoo-characters.ts";

it.layer(NodeServices.layer)("yunoo characters", (it) => {
  it.effect("the committed SVGs and index match the generator", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* path.fromFileUrl(
        new URL("../packages/shared/assets/yunoo-characters/", import.meta.url),
      );
      const generated = yunooCharacterFiles();
      assert.deepStrictEqual(
        [...(yield* fs.readDirectory(dir))].toSorted(),
        [...generated.keys()].toSorted(),
      );
      for (const [name, content] of generated) {
        assert.strictEqual(yield* fs.readFileString(path.join(dir, name)), content, name);
      }
    }),
  );
});
