import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NetService from "@yunoo/shared/Net";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "./config.ts";
import { runServer } from "./server.ts";
import { ServerStop } from "./serverStop.ts";

it.effect("each server has a stop of its own, and not the one there is without a server", () =>
  Effect.gen(function* () {
    const seen: Array<typeof ServerStop.Service> = [];
    // The first thing a server does is to draw its id: it sees what the server is given, and
    // goes no further.
    const random = Layer.mock(SecureRandom.SecureRandom)({
      uuidV4: () =>
        Effect.flatMap(ServerStop, (stop) => {
          seen.push(stop);
          return Effect.die(new Error("Seen enough."));
        }),
    });
    yield* Effect.exit(runServer).pipe(Effect.provide(random));
    yield* Effect.exit(runServer).pipe(Effect.provide(random));
    assert.lengthOf(seen, 2);
    assert.lengthOf(new Set([...seen, yield* ServerStop]), 3);
  }).pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "yunoo-server-test-" }).pipe(
        Layer.provideMerge(Layer.merge(NodeServices.layer, NetService.layer)),
      ),
    ),
  ),
);

// The whole start, in a process of its own: any step of it may write the settings file first.
const startServer = Effect.fnUntraced(
  function* (home: string, launchedBy: "terminal" | "desktop app") {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const port = yield* (yield* NetService.NetService).findAvailablePort(0);
    const baseDir = path.join(home, "yunoo");
    const bootstrap = JSON.stringify({
      mode: "desktop",
      noBrowser: true,
      port,
      yunooHome: baseDir,
      host: "127.0.0.1",
      desktopBootstrapToken: "bootstrap-token",
      tailscaleServeEnabled: false,
      tailscaleServePort: 443,
    });
    const server = yield* spawner.spawn(
      ChildProcess.make(
        process.execPath,
        [
          path.join(import.meta.dirname, "bin.ts"),
          ...(launchedBy === "terminal"
            ? ["serve", "--host", "127.0.0.1", "--port", String(port), "--base-dir", baseDir]
            : ["--bootstrap-fd", "3"]),
        ],
        {
          cwd: home,
          env: { PATH: "/usr/bin:/bin", HOME: home, TMPDIR: home },
          extendEnv: false,
          stderr: "ignore",
          additionalFds: {
            fd3: { type: "input", stream: Stream.make(new TextEncoder().encode(`${bootstrap}\n`)) },
          },
        },
      ),
    );
    const ready = yield* server.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.filter((line) => line.includes("V2 orchestration recovery completed")),
      Stream.runHead,
    );
    assert.isTrue(ready._tag === "Some", "the server stopped before it was ready");
    return yield* fs
      .readFileString(path.join(baseDir, "userdata", "settings.json"))
      .pipe(
        Effect.map((contents) => JSON.parse(contents).storageCleanup?.worktreeOnMerge === true),
      );
  },
  // Stopped once this returns.
  Effect.scoped,
);

it.live.each(["terminal", "desktop app"] as const)(
  "cleans up merged worktrees on a server started for the first time from the %s only",
  (launchedBy) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-first-start-" });
      const saved = `${home}/yunoo/userdata`;
      if (launchedBy === "desktop app") {
        // The app opens the folder before its server does.
        yield* fs.makeDirectory(saved, { recursive: true });
        yield* fs.writeFileString(`${saved}/desktop-settings.json`, "{}");
      }
      assert.isTrue(yield* startServer(home, launchedBy));
      // What a first start cut short leaves, or an older server whose settings are all defaults.
      yield* fs.remove(`${saved}/settings.json`);
      yield* fs.remove(`${saved}/environment-id`);
      assert.isFalse(yield* startServer(home, launchedBy));
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.provideMerge(NetService.layer, NodeServices.layer)),
    ),
);
