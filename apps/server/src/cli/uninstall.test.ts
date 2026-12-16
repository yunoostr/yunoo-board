// @effect-diagnostics nodeBuiltinImport:off - The test observes a real cleanup-shell spawn failure.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestConsole from "effect/testing/TestConsole";
import { Command } from "effect/cli";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as NetService from "@yunoo/shared/Net";
import { ChildProcessSpawner } from "effect/process";
import { afterEach, vi } from "vite-plus/test";

import packageJson from "../../package.json" with { type: "json" };
import * as BootService from "../cloud/bootService.ts";
import { posixLauncherScript } from "../cloud/pinnedRuntime.ts";
import { loginShell, serveStatus, TAILSCALE_STATUS } from "../testUtils/fakeSpawner.ts";
import {
  findOwnedLauncher,
  findRecordedLaunchers,
  spawnWindowsRemoval,
  uninstallCommand,
} from "./uninstall.ts";

vi.mock("node:child_process", { spy: true });

afterEach(() => vi.restoreAllMocks());

it.layer(Layer.mergeAll(NodeServices.layer, NetService.layer))("yunoo uninstall command", (it) => {
  it.effect.each([
    {
      label: "names another home's service it leaves installed",
      installedBaseDir: "/home/me/.yunoo",
      otherFromRead: 1,
      removed: [],
      output: "--base-dir '/home/me/.yunoo'",
    },
  ])("$label", (input) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-uninstall-cli-test-" });
      const uninstalls: Array<true> = [];
      let reads = 0;
      vi.spyOn(BootService, "layer").mockReturnValue(
        Layer.succeed(
          BootService.BootService,
          BootService.BootService.of({
            status: Effect.sync(() => ({
              supported: true,
              installed: true,
              current: true,
              ...(input.installedBaseDir === undefined
                ? {}
                : { installedBaseDir: input.installedBaseDir }),
              ...(++reads >= input.otherFromRead ? { otherBaseDir: "/home/me/.yunoo" } : {}),
              unitPath: "/home/me/.config/systemd/user/yunoo.service",
              logPath: "/home/me/.yunoo/userdata/logs/boot-service.log",
            })),
            withStopped: (operation) => operation,
            restart: Effect.die("unexpected restart"),
            install: () => Effect.die("unexpected install"),
            uninstall: Effect.sync(() => {
              uninstalls.push(true);
              return true;
            }),
          }),
        ),
      );

      const output = yield* Command.runWith(uninstallCommand, { version: packageJson.version })([
        "--base-dir",
        baseDir,
        "--yes",
      ]).pipe(
        Effect.andThen(TestConsole.logLines),
        Effect.map((lines) => lines.join("\n")),
        Effect.provideService(HostProcess.Environment, {}),
        Effect.provideService(HostProcess.IsExecutable, false),
        Effect.provide(
          Layer.mergeAll(
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
            Layer.fresh(TestConsole.layer),
          ),
        ),
      );
      assert.deepStrictEqual(uninstalls, input.removed);
      assert.include(output, input.output);
    }),
  );

  it.effect(
    "clears the access choice and what yunoo keeps in its home, but not userdata, worktrees or the user's service.env entries",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-uninstall-cli-test-" });
        for (const dir of ["ssh-launch/key", "caches", "userdata", "worktrees/thread"]) {
          yield* fs.makeDirectory(`${baseDir}/${dir}`, { recursive: true });
        }
        yield* fs.writeFileString(`${baseDir}/usage-host-id`, "x\n");
        yield* fs.writeFileString(
          `${baseDir}/service.env`,
          "OP_SERVICE_ACCOUNT_TOKEN=secret\nYUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=true\n",
        );
        vi.spyOn(BootService, "layer").mockReturnValue(
          Layer.succeed(
            BootService.BootService,
            BootService.BootService.of({
              status: Effect.succeed({
                supported: true,
                installed: false,
                current: false,
                unitPath: "/home/me/.config/systemd/user/yunoo.service",
                logPath: "/home/me/.yunoo/userdata/logs/boot-service.log",
              }),
              withStopped: (operation) => operation,
              restart: Effect.die("unexpected restart"),
              install: () => Effect.die("unexpected install"),
              uninstall: Effect.die("unexpected service removal"),
            }),
          ),
        );

        yield* Command.runWith(uninstallCommand, { version: packageJson.version })([
          "--base-dir",
          baseDir,
          "--yes",
        ]).pipe(
          Effect.provideService(HostProcess.Environment, {}),
          Effect.provideService(HostProcess.IsExecutable, false),
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
        );

        assert.deepStrictEqual((yield* fs.readDirectory(baseDir)).toSorted(), [
          "service.env",
          "userdata",
          "worktrees",
        ]);
        assert.strictEqual(
          yield* fs.readFileString(`${baseDir}/service.env`),
          "OP_SERVICE_ACCOUNT_TOKEN=secret\n",
        );
      }),
  );

  it.effect("removes the Tailscale Serve route yunoo up made", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-uninstall-cli-test-" });
      yield* fs.writeFileString(
        `${baseDir}/service.env`,
        "YUNOO_LAN=false\nYUNOO_TAILSCALE_SERVE=true\n",
      );
      vi.spyOn(BootService, "layer").mockReturnValue(
        Layer.succeed(
          BootService.BootService,
          BootService.BootService.of({
            status: Effect.succeed({
              supported: true,
              installed: true,
              current: true,
              installedBaseDir: baseDir,
              unitPath: "/home/me/.config/systemd/user/yunoo.service",
              logPath: "/home/me/.yunoo/userdata/logs/boot-service.log",
            }),
            withStopped: (operation) => operation,
            restart: Effect.die("unexpected restart"),
            install: () => Effect.die("unexpected install"),
            uninstall: Effect.succeed(true),
          }),
        ),
      );
      const tailscale = {
        status: TAILSCALE_STATUS,
        serve: serveStatus("http://127.0.0.1:3773"),
        prefs: {},
        changes: [],
      };

      const output = yield* Command.runWith(uninstallCommand, { version: packageJson.version })([
        "--base-dir",
        baseDir,
        "--yes",
      ]).pipe(
        Effect.andThen(TestConsole.logLines),
        Effect.map((lines) => lines.join("\n")),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, loginShell([], tailscale)),
        Effect.provideService(HostProcess.Environment, {}),
        Effect.provideService(HostProcess.IsExecutable, false),
        Effect.provide(
          Layer.mergeAll(
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
            Layer.fresh(TestConsole.layer),
          ),
        ),
      );
      assert.include(output, "  the Tailscale Serve route on HTTPS port 443");
      assert.include(output, "Removed the Tailscale Serve route.");
      assert.deepStrictEqual(tailscale.changes, [["serve", "--https=443", "--set-path=/", "off"]]);
    }),
  );

  it.effect.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "removes a pre-recording install's command when another version runs it",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-uninstall-cli-test-" });
        const baseDir = path.join(home, ".yunoo");
        const entry = (version: string) => path.join(baseDir, "runtime/versions", version, "yunoo");
        const installed = entry("0.1.0");
        for (const executable of [installed, entry(packageJson.version)]) {
          yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
          yield* fs.writeFileString(executable, "", { mode: 0o755 });
        }
        const binDir = path.join(home, ".local/bin");
        const launcher = path.join(binDir, "yunoo");
        yield* fs.makeDirectory(binDir, { recursive: true });
        yield* fs.symlink(installed, launcher);
        vi.spyOn(BootService, "layer").mockReturnValue(
          Layer.succeed(
            BootService.BootService,
            BootService.BootService.of({
              status: Effect.succeed({
                supported: true,
                installed: false,
                current: false,
                unitPath: path.join(home, "yunoo.service"),
                logPath: path.join(home, "boot-service.log"),
              }),
              withStopped: (operation) => operation,
              restart: Effect.die("unexpected restart"),
              install: () => Effect.die("unexpected install"),
              uninstall: Effect.die("unexpected service removal"),
            }),
          ),
        );

        yield* Command.runWith(uninstallCommand, { version: packageJson.version })([
          "--base-dir",
          baseDir,
          "--yes",
        ]).pipe(
          Effect.provideService(HostProcess.Environment, { PATH: binDir }),
          Effect.provideService(HostProcess.HomeDirectory, home),
          Effect.provideService(HostProcess.IsExecutable, true),
          Effect.provideService(HostProcess.InvokedAs, entry(packageJson.version)),
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
        );

        assert.isFalse(yield* fs.exists(path.join(baseDir, "runtime")));
        assert.isFalse(yield* fs.readLink(launcher).pipe(Effect.isSuccess));
      }),
  );
});

it.layer(NodeServices.layer)("yunoo uninstall launcher", (it) => {
  it.effect("claims only a launcher that points into this home's runtime tree", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      // macOS spells the temp folder /var but resolves it to /private/var.
      const root = yield* fs
        .makeTempDirectoryScoped({ prefix: "yunoo-uninstall-" })
        .pipe(Effect.flatMap(fs.realPath));
      const versionsDir = path.join(root, "runtime/versions");
      const exe = path.join(versionsDir, "1.0.0/yunoo");
      const otherExe = path.join(root, "other/runtime/versions/1.0.0/yunoo");
      const copy = path.join(root, "copy/yunoo");
      for (const file of [exe, otherExe, copy]) {
        yield* fs.makeDirectory(path.dirname(file), { recursive: true });
        yield* fs.writeFileString(file, "");
      }
      const ours = path.join(root, "bin/yunoo");
      const theirs = path.join(root, "other/bin/yunoo");
      yield* fs.makeDirectory(path.dirname(ours), { recursive: true });
      yield* fs.makeDirectory(path.dirname(theirs), { recursive: true });
      yield* fs.symlink(exe, ours);
      yield* fs.symlink(otherExe, theirs);

      assert.equal(yield* findOwnedLauncher({ launchedAs: ours, versionsDir }), ours);
      assert.isUndefined(yield* findOwnedLauncher({ launchedAs: theirs, versionsDir }));
      assert.isUndefined(yield* findOwnedLauncher({ launchedAs: copy, versionsDir }));
      assert.isUndefined(yield* findOwnedLauncher({ launchedAs: undefined, versionsDir }));
      // A script launcher execs by absolute path, so argv0 names the executable.
      const scriptDir = path.join(root, "script-bin");
      const script = path.join(scriptDir, "yunoo");
      yield* fs.makeDirectory(scriptDir);
      yield* fs.writeFileString(script, posixLauncherScript(exe), { mode: 0o755 });
      assert.equal(
        yield* findOwnedLauncher({ launchedAs: exe, versionsDir }).pipe(
          Effect.provideService(HostProcess.Environment, { PATH: scriptDir }),
        ),
        script,
      );
      const editedScript = path.join(scriptDir, "yunoo-edited");
      yield* fs.writeFileString(editedScript, `${posixLauncherScript(exe)}# mine\n`);

      // On Windows, only the shim exactly as written is ours; a user's wrapper stays.
      const shimDir = path.join(root, "win-bin");
      const shim = path.join(shimDir, "yunoo.cmd");
      yield* fs.makeDirectory(shimDir);
      const windowsOwner = (contents: string) =>
        fs
          .writeFileString(shim, contents)
          .pipe(
            Effect.andThen(findOwnedLauncher({ launchedAs: exe, versionsDir })),
            Effect.provideService(HostProcess.Platform, "win32"),
            Effect.provideService(HostProcess.Environment, { PATH: shimDir }),
          );
      assert.equal(yield* windowsOwner(`@echo off\r\n"${exe}" %*`), shim);
      assert.isUndefined(yield* windowsOwner(`@echo off\r\nset FOO=1\r\n"${exe}" %*`));

      // Another version than the installed one can run uninstall, so it also reads the
      // recorded launchers: through a symlinked home, and dangling after a prune.
      const throughAlias = path.join(root, "bin/yunoo-alias");
      const pruned = path.join(root, "bin/yunoo-pruned");
      const scriptThroughAlias = path.join(scriptDir, "yunoo-alias");
      const prunedScript = path.join(scriptDir, "yunoo-pruned");
      yield* fs.symlink(root, path.join(root, "alias"));
      yield* fs.symlink(path.join(root, "alias/runtime/versions/1.0.0/yunoo"), throughAlias);
      yield* fs.symlink(path.join(versionsDir, "0.9.0/yunoo"), pruned);
      yield* fs.writeFileString(
        scriptThroughAlias,
        posixLauncherScript(path.join(root, "alias/runtime/versions/1.0.0/yunoo")),
        { mode: 0o755 },
      );
      yield* fs.writeFileString(
        prunedScript,
        posixLauncherScript(path.join(versionsDir, "0.9.0/yunoo")),
        { mode: 0o755 },
      );
      // Another program inside a version is not a launcher.
      const sibling = path.join(root, "bin/yunoo-sibling");
      yield* fs.symlink(path.join(versionsDir, "1.0.0/node"), sibling);
      yield* fs.writeFileString(
        path.join(root, "runtime/launchers"),
        [
          ours,
          theirs,
          copy,
          throughAlias,
          pruned,
          sibling,
          script,
          scriptThroughAlias,
          prunedScript,
          editedScript,
          path.join(root, "missing"),
        ].join("\n") + "\n",
      );
      for (const dir of [versionsDir, path.join(root, "alias/runtime/versions")]) {
        assert.deepStrictEqual(yield* findRecordedLaunchers(dir), [
          ours,
          throughAlias,
          pruned,
          script,
          scriptThroughAlias,
          prunedScript,
        ]);
      }

      // On Windows only an unedited yunoo.cmd is ours; a hand-edited wrapper belongs to the user.
      const cmd = path.join(root, "bin/yunoo.cmd");
      const edited = path.join(root, "bin/edited.cmd");
      yield* fs.writeFileString(cmd, `@echo off\r\n"${exe}" %*`);
      yield* fs.writeFileString(edited, `@echo off\r\nset "YUNOO_HOME=D:\\other"\r\n"${exe}" %*`);
      yield* fs.writeFileString(path.join(root, "runtime/launchers"), `${cmd}\r\n${edited}\r\n`);
      assert.deepStrictEqual(
        yield* findRecordedLaunchers(versionsDir).pipe(
          Effect.provideService(HostProcess.Platform, "win32"),
        ),
        [cmd],
      );
    }).pipe(Effect.provideService(HostProcess.Platform, "linux")),
  );
});

it.live.runIf(HostProcess.Platform.defaultValue() === "win32")(
  "yunoo uninstall has cmd.exe remove the runtime directory with System32 tools, preserving spaces and literal environment-variable syntax",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-uninstall-" });
      const runtimeDir = path.join(root, "yunoo home %COMSPEC% !COMSPEC! & data", "runtime");
      yield* fs.makeDirectory(path.join(runtimeDir, "versions", "1.0.0"), { recursive: true });
      yield* fs.writeFileString(path.join(runtimeDir, "versions", "1.0.0", "yunoo.exe"), "");

      // The directory `yunoo uninstall` is run from holds its own `ping`, which must stay unused.
      const marker = path.join(root, "ping-ran.txt");
      yield* fs.writeFileString(path.join(root, "ping.cmd"), '@echo ran>"%~dp0ping-ran.txt"\r\n');
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const previous = process.cwd();
          process.chdir(root);
          return previous;
        }),
        (previous) => Effect.sync(() => process.chdir(previous)),
      );

      const child = spawnWindowsRemoval(yield* HostProcess.Environment, runtimeDir);
      yield* Effect.callback<void, Error>((resume) => {
        child.once("error", (error) => resume(Effect.fail(error)));
        child.once("exit", (code) =>
          resume(code === 0 ? Effect.void : Effect.die(`cmd.exe exited with ${code}`)),
        );
      });

      assert.isFalse(yield* fs.exists(runtimeDir));
      assert.isFalse(yield* fs.exists(marker));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
