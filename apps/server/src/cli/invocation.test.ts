import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { resolveHostCliCommand, resolveRootCliCommand } from "./invocation.ts";

it.layer(NodeServices.layer)("root CLI commands", (it) => {
  const rootCommand = (input: {
    readonly node: string;
    readonly entry: string;
    readonly path?: string;
    readonly env?: Record<string, string>;
    readonly executable?: boolean;
    readonly args?: ReadonlyArray<string>;
  }) =>
    resolveRootCliCommand("browser setup", input.args).pipe(
      Effect.provideService(HostProcess.ExecutablePath, input.node),
      Effect.provideService(HostProcess.Arguments, [input.node, input.entry]),
      Effect.provideService(HostProcess.IsExecutable, input.executable ?? false),
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.Environment, { PATH: input.path ?? "", ...input.env }),
    );

  const pathWithYunoo = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const bin = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(path.join(bin, "yunoo"), "#!/bin/sh\n", { mode: 0o755 });
    return bin;
  });

  it.effect("keeps a user-installed Node reachable when the command runs under sudo", () =>
    Effect.gen(function* () {
      const entry = "/home/bob/.local/lib/node_modules/yunoo/dist/bin.mjs";
      expect(yield* rootCommand({ node: "/usr/bin/node", entry })).toBe("sudo yunoo browser setup");
      expect(yield* rootCommand({ node: "/home/bob/.nvm/versions/node/v24/bin/node", entry })).toBe(
        'sudo env "PATH=$PATH" yunoo browser setup',
      );
      expect(
        yield* rootCommand({
          node: "/home/bob/.local/node/bin/node",
          entry: "/home/bob/.local/lib/node_modules/yunoo/dist/bin.mjs",
          path: yield* pathWithYunoo,
        }),
      ).toBe('sudo env "PATH=$PATH" yunoo browser setup');
    }),
  );

  it.effect("names this install's launcher when yunoo is not on PATH", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const shim = path.join(home, ".local bin", "yunoo");
      yield* fs.makeDirectory(path.dirname(shim), { recursive: true });
      yield* fs.writeFileString(shim, "#!/bin/sh\n", { mode: 0o755 });
      const desktop = {
        node: "/tmp/.mount_Yunooabc/yunoo",
        entry: "/tmp/.mount_Yunooabc/resources/app.asar/apps/server/dist/bin.mjs",
        env: { YUNOO_CLI_PATH: shim },
      };

      expect(yield* rootCommand(desktop)).toBe(`sudo '${shim}' browser setup`);

      // An unrelated `yunoo` on PATH is another install's CLI.
      expect(yield* rootCommand({ ...desktop, path: yield* pathWithYunoo })).toBe(
        `sudo '${shim}' browser setup`,
      );

      // The link the app installs onto PATH leads to its own launcher, so plain `yunoo` is right.
      const linked = yield* fs.makeTempDirectoryScoped();
      yield* fs.symlink(shim, path.join(linked, "yunoo"));
      expect(yield* rootCommand({ ...desktop, path: linked })).toBe(
        'sudo env "PATH=$PATH" yunoo browser setup',
      );

      expect(
        yield* rootCommand({
          node: "/opt/yunoo/yunoo",
          entry: "/opt/yunoo/yunoo",
          executable: true,
        }),
      ).toBe("sudo /opt/yunoo/yunoo browser setup");

      // A standalone executable started directly (systemd, no launcher) is still this install.
      expect(
        yield* rootCommand({
          node: "/opt/yunoo/yunoo",
          entry: "/opt/yunoo/yunoo",
          executable: true,
          path: yield* pathWithYunoo,
        }),
      ).toBe("sudo /opt/yunoo/yunoo browser setup");

      expect(
        yield* rootCommand({ ...desktop, env: { YUNOO_CLI_PATH: path.join(home, "gone") } }),
      ).toBe('sudo env "PATH=$PATH" yunoo browser setup');
    }),
  );

  it.effect("names plain yunoo when the launcher script on PATH runs this version", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const version = path.join(home, "runtime", "versions", "0.3.1", "yunoo");
      yield* fs.makeDirectory(path.dirname(version), { recursive: true });
      yield* fs.writeFileString(version, "", { mode: 0o755 });
      const bin = path.join(home, "bin");
      yield* fs.makeDirectory(bin);
      yield* fs.writeFileString(path.join(bin, "yunoo"), `#!/bin/sh\nexec '${version}' "$@"\n`, {
        mode: 0o755,
      });
      const resolve = (executable: string) =>
        resolveHostCliCommand("pair").pipe(
          Effect.provideService(HostProcess.ExecutablePath, executable),
          Effect.provideService(HostProcess.Arguments, [executable, ""]),
          Effect.provideService(HostProcess.IsExecutable, true),
          Effect.provideService(HostProcess.Platform, "linux"),
          Effect.provideService(HostProcess.Environment, { PATH: bin }),
        );

      expect((yield* resolve(version)).command).toBe("yunoo pair");
      const other = path.join(home, "runtime", "versions", "0.3.0", "yunoo");
      yield* fs.makeDirectory(path.dirname(other), { recursive: true });
      yield* fs.writeFileString(other, "", { mode: 0o755 });
      expect((yield* resolve(other)).command).toBe(`${other} pair`);
    }),
  );
});
