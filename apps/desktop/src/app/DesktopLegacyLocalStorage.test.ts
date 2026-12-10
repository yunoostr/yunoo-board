import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { vi } from "vite-plus/test";

import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopLegacyLocalStorage from "./DesktopLegacyLocalStorage.ts";

const reads = vi.hoisted(() => ({ calls: [] as Array<string> }));
vi.mock("./chromiumLocalStorage.ts", async () => {
  const Effect = await import("effect/Effect");
  return {
    readChromiumLocalStorage: (directory: string, origin: string) =>
      Effect.sync(() => {
        reads.calls.push(origin);
        const entries: Array<[string, string]> = directory.includes("T3 Code (Alpha)")
          ? [
              ["t3code:theme", "v1"],
              ["v1-only", "v1"],
            ]
          : [["t3code:theme", "own"]];
        return new Map(entries);
      }),
  };
});

const layerFor = (appDataDirectory: string) =>
  DesktopLegacyLocalStorage.layer.pipe(
    Layer.provide(
      Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
        isDevelopment: false,
        appDataDirectory,
      } as DesktopEnvironment.DesktopEnvironment["Service"]),
    ),
    Layer.provideMerge(NodeServices.layer),
  );

it.effect("imports this profile's t3code://app Local Storage once, over V1 values", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-legacy-ls-" });
    const userData = path.join(root, "profile");
    const appData = path.join(root, "appdata");
    for (const leveldb of [
      path.join(userData, "Local Storage", "leveldb"),
      path.join(appData, "T3 Code (Alpha)", "Local Storage", "leveldb"),
    ]) {
      yield* fs.makeDirectory(leveldb, { recursive: true });
      yield* fs.writeFileString(path.join(leveldb, "LOG"), "x");
    }

    yield* Effect.gen(function* () {
      const service = yield* DesktopLegacyLocalStorage.DesktopLegacyLocalStorage;
      yield* service.load(userData);
      assert.deepEqual(reads.calls, ["t3code://app", "t3code://app"]);
      assert.deepEqual(Option.getOrNull(yield* service.take), {
        "t3code:theme": "own",
        "v1-only": "v1",
      });
      yield* service.complete;

      reads.calls.length = 0;
      yield* service.load(userData);
      assert.deepEqual(reads.calls, []);
      assert.isTrue(Option.isNone(yield* service.take));
    }).pipe(Effect.provide(layerFor(appData)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
