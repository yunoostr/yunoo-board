import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@yunoo/shared/HostProcess";
import { CLI_RELEASE_LATEST_URL } from "@yunoo/shared/cliRelease";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as TestConsole from "effect/testing/TestConsole";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as BootService from "../cloud/bootService.ts";
import { readLastUpdate } from "../cloud/lastUpdate.ts";
import { pinnedRuntimePaths, posixLauncherScript } from "../cloud/pinnedRuntime.ts";
import * as ProcessRunner from "../processRunner.ts";
import { repointLauncher, runUpdate } from "./update.ts";

const archiveBytes = new TextEncoder().encode("not really a tarball");
const sha256 = (bytes: Uint8Array) =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", bytes)).pipe(
    Effect.map((digest) => Buffer.from(digest).toString("hex")),
  );

const releaseHttpClient = (input: {
  readonly latest: string;
  readonly checksum: string;
  readonly requests?: Array<string>;
}) =>
  HttpClient.make((request) => {
    input.requests?.push(request.url);
    const version = /\/v([^/]+)\/SHA256SUMS$/.exec(request.url)?.[1];
    const body =
      request.url === CLI_RELEASE_LATEST_URL
        ? JSON.stringify({ tag_name: `v${input.latest}` })
        : version !== undefined
          ? `${input.checksum}  yunoo-${version}-linux-x64.tar.gz\n`
          : archiveBytes;
    return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(body)));
  });

const offlineHttpClient = HttpClient.make((request) =>
  Effect.fail(
    new HttpClientError.HttpClientError({
      reason: new HttpClientError.TransportError({ request, description: "offline" }),
    }),
  ),
);

/** Unpacks a fake runtime that reports `version`; any other command succeeds silently. */
const releaseRunner = (fs: FileSystem.FileSystem, path: Path.Path, version: string) =>
  ProcessRunner.ProcessRunner.of({
    run: (input) =>
      Effect.gen(function* () {
        const stagingDir = input.args[input.args.indexOf("-C") + 1];
        if (input.command === "tar" && stagingDir !== undefined) {
          yield* fs.writeFileString(path.join(stagingDir, "yunoo"), "").pipe(Effect.orDie);
        }
        return {
          stdout: input.args.includes("--version") ? `yunoo v${version}\n` : "",
          stderr: "",
          code: ChildProcessSpawner.ExitCode(0),
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
          stdoutInvalidUtf8: false,
          stderrInvalidUtf8: false,
        };
      }),
  });

/** This home's service on 0.2.0, running or stopped; `installs` records what the update asks of it. */
const fakeService = (
  baseDir: string,
  service: { readonly running: boolean } | undefined,
  installs: Array<{ readonly version: string; readonly start: boolean | undefined }>,
  version = "0.2.0",
) =>
  BootService.BootService.of({
    status: Effect.succeed({
      supported: true,
      installed: service !== undefined,
      current: false,
      ...(service === undefined
        ? {}
        : {
            installedVersion: "0.2.0",
            installedBaseDir: baseDir,
            problems: service.running ? [] : ["service-stopped" as const],
          }),
      unitPath: `${baseDir}/yunoo.service`,
      logPath: `${baseDir}/boot-service.log`,
    }),
    install: (options) =>
      Effect.sync(() => {
        installs.push({ version, start: options?.start });
        return {
          program: [`${baseDir}/runtime/versions/${version}/yunoo`, "__service-launcher"],
          baseDir,
          logPath: `${baseDir}/boot-service.log`,
          unitPath: `${baseDir}/yunoo.service`,
        };
      }),
    restart: Effect.die("unexpected service restart"),
    withStopped: (operation) => operation,
    uninstall: Effect.die("unexpected service uninstall"),
  });

it.layer(NodeServices.layer)("yunoo update", (it) => {
  const update = (input: {
    readonly latest: string;
    readonly checksum?: string;
    readonly offline?: boolean;
    readonly requestedVersion?: string;
    readonly allowDowngrade?: boolean;
    readonly service?: { readonly running: boolean };
    readonly bundledWithDesktopApp?: boolean;
  }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-update-" });
      const checksum = input.checksum ?? (yield* sha256(archiveBytes));
      const earlierLines = (yield* TestConsole.logLines).length;
      const serviceInstalls: Array<{
        readonly version: string;
        readonly start: boolean | undefined;
      }> = [];
      const exit = yield* runUpdate({
        baseDir,
        logsDir: path.join(baseDir, "logs"),
        currentVersion: "0.2.0",
        bundledWithDesktopApp: input.bundledWithDesktopApp ?? false,
        requestedVersion: input.requestedVersion,
        allowDowngrade: input.allowDowngrade ?? false,
        assumeYes: true,
        serviceFor: (version) =>
          Layer.succeed(
            BootService.BootService,
            fakeService(baseDir, input.service, serviceInstalls, version),
          ),
      }).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          input.offline === true
            ? offlineHttpClient
            : releaseHttpClient({ latest: input.latest, checksum }),
        ),
        Effect.provideService(
          ProcessRunner.ProcessRunner,
          releaseRunner(fs, path, (input.requestedVersion ?? input.latest).replace(/^v/, "")),
        ),
        Effect.provideService(
          BootService.BootService,
          fakeService(baseDir, input.service, serviceInstalls),
        ),
        Effect.provideService(HostProcess.Platform, "linux"),
        Effect.provideService(HostProcess.Architecture, "x64"),
        Effect.provideService(HostProcess.Environment, {}),
        Effect.provideService(HostProcess.IsExecutable, false),
        Effect.exit,
      );
      const installed = (version: string) =>
        fs.exists(pinnedRuntimePaths(path, baseDir, version, "linux").sentinelPath);
      return {
        exit,
        versionsDirExists: yield* fs.exists(path.join(baseDir, "runtime", "versions")),
        lastUpdate: yield* readLastUpdate(baseDir),
        error: exit._tag === "Failure" ? String(exit.cause) : undefined,
        output: (yield* TestConsole.logLines).slice(earlierLines).join("\n"),
        installed,
        serviceInstalls,
      };
    }).pipe(Effect.provide(TestConsole.layer));

  it.effect("sends the desktop app's command back to the app without contacting GitHub", () =>
    Effect.gen(function* () {
      for (const requested of [{}, { requestedVersion: "0.3.0" }]) {
        const result = yield* update({
          latest: "0.3.0",
          offline: true,
          bundledWithDesktopApp: true,
          ...requested,
        });
        assert.equal(result.exit._tag, "Success");
        assert.equal(
          result.output,
          "This yunoo command comes with the desktop app and updates with it.\nOpen yunoo, then Settings → Updates → Check for Updates.",
        );
        assert.isFalse(result.versionsDirExists);
      }
    }).pipe(Effect.scoped),
  );

  it.effect("says so when the latest release is already installed", () =>
    Effect.gen(function* () {
      const result = yield* update({ latest: "0.2.0" });
      assert.equal(result.exit._tag, "Success");
      assert.equal(result.output, "yunoo 0.2.0 is up to date.");
      assert.isNull(result.lastUpdate);
    }).pipe(Effect.scoped),
  );

  it.effect("installs the latest release once its checksum matches", () =>
    Effect.gen(function* () {
      const result = yield* update({ latest: "0.3.0" });
      assert.equal(result.exit._tag, "Success");
      assert.include(result.output, "Updated to yunoo 0.3.0.");
      assert.isTrue(yield* result.installed("0.3.0"));
      assert.isTrue(result.versionsDirExists);
      assert.deepInclude(result.lastUpdate, {
        from: "0.2.0",
        to: "0.3.0",
        ok: true,
        message: "Updated to yunoo 0.3.0.",
      });
    }).pipe(Effect.scoped),
  );

  it.effect("restarts a running service on the new version", () =>
    Effect.gen(function* () {
      const result = yield* update({ latest: "0.3.0", service: { running: true } });
      assert.equal(result.error, undefined);
      assert.deepStrictEqual(result.serviceInstalls, [{ version: "0.3.0", start: true }]);
      assert.include(result.output, "Updated to yunoo 0.3.0.");
      assert.notInclude(result.output, "stopped");
    }).pipe(Effect.scoped),
  );

  it.effect("points a stopped service at the new version and leaves it stopped", () =>
    Effect.gen(function* () {
      const result = yield* update({ latest: "0.3.0", service: { running: false } });
      assert.equal(result.error, undefined);
      assert.deepStrictEqual(result.serviceInstalls, [{ version: "0.3.0", start: false }]);
      assert.include(result.output, "The service is stopped; start it with yunoo service restart.");
    }).pipe(Effect.scoped),
  );

  it.effect("changes nothing when the archive does not match its checksum", () =>
    Effect.gen(function* () {
      const result = yield* update({ latest: "0.3.0", checksum: "0".repeat(64) });
      assert.include(
        result.error,
        "Checksum mismatch for yunoo-0.3.0-linux-x64.tar.gz. Nothing changed.",
      );
      assert.isFalse(yield* result.installed("0.3.0"));
      assert.deepInclude(result.lastUpdate, {
        from: "0.2.0",
        to: "0.3.0",
        ok: false,
        message: "Checksum mismatch for yunoo-0.3.0-linux-x64.tar.gz. Nothing changed.",
      });
    }).pipe(Effect.scoped),
  );

  it.effect("changes nothing when GitHub cannot be reached", () =>
    Effect.gen(function* () {
      const result = yield* update({ latest: "0.3.0", offline: true });
      assert.include(result.error, "Could not reach GitHub. Nothing changed.");
    }).pipe(Effect.scoped),
  );

  it.effect("refuses an older version without --allow-downgrade", () =>
    Effect.gen(function* () {
      const refused = yield* update({ latest: "0.2.0", requestedVersion: "0.1.0" });
      assert.include(refused.error, "Pass --allow-downgrade");
      assert.isFalse(yield* refused.installed("0.1.0"));

      const allowed = yield* update({
        latest: "0.2.0",
        requestedVersion: "v0.1.0",
        allowDowngrade: true,
      });
      assert.equal(allowed.error, undefined);
      assert.isTrue(yield* allowed.installed("0.1.0"));
    }).pipe(Effect.scoped),
  );
});

it.layer(NodeServices.layer)("yunoo update launcher", (it) => {
  it.effect(
    "replaces a legacy symlink and recorded scripts with one that execs the new version",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-update-" });
        const oldExe = path.join(root, "runtime/versions/1.0.0/yunoo");
        const newExe = path.join(root, "runtime/versions/2.0.0/yunoo");
        const launcher = path.join(root, "bin/yunoo");
        for (const file of [oldExe, newExe]) {
          yield* fs.makeDirectory(path.dirname(file), { recursive: true });
          yield* fs.writeFileString(file, "");
        }
        yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
        yield* fs.symlink(oldExe, launcher);
        const script = path.join(root, "bin/yunoo-script");
        yield* fs.writeFileString(script, posixLauncherScript(oldExe), { mode: 0o755 });
        yield* fs.writeFileString(path.join(root, "runtime/launchers"), `${script}\n`);

        const repointed = yield* repointLauncher({
          launchedAs: launcher,
          baseDir: root,
          targetEntryPath: newExe,
        });

        assert.deepStrictEqual(Option.getOrUndefined(repointed), launcher);
        for (const file of [launcher, script]) {
          assert.equal(yield* fs.readFileString(file), posixLauncherScript(newExe));
        }
        // Replaced, not written through.
        assert.equal(yield* fs.readFileString(oldExe), "");
      }).pipe(Effect.scoped, Effect.provideService(HostProcess.Platform, "linux")),
  );

  it.effect("repoints a recorded Windows launcher outside PATH and leaves an edited one", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const runtimeDir = path.join(root, "home", "runtime");
      const launcher = path.join(root, "custom bin", "yunoo.cmd");
      const launchedAs = path.join(runtimeDir, "versions", "1.0.0", "yunoo.exe");
      const targetEntryPath = path.join(runtimeDir, "versions", "2.0.0", "yunoo.exe");
      yield* fs.makeDirectory(runtimeDir, { recursive: true });
      yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
      yield* fs.writeFileString(launcher, `@echo off\r\n"${launchedAs}" %*`);
      yield* fs.writeFileString(path.join(runtimeDir, "launchers"), `${launcher}\r\n`);
      const wrapper = path.join(root, "wrapper bin", "yunoo.cmd");
      const wrapped = `@echo off\r\nset YUNOO_FLAG=1\r\n"${launchedAs}" %*`;
      yield* fs.makeDirectory(path.dirname(wrapper), { recursive: true });
      yield* fs.writeFileString(wrapper, wrapped);

      const repointed = yield* repointLauncher({
        launchedAs,
        baseDir: path.join(root, "home"),
        targetEntryPath,
      }).pipe(Effect.provideService(HostProcess.Environment, { PATH: path.dirname(wrapper) }));

      assert.equal(Option.getOrUndefined(repointed), launcher);
      assert.equal(yield* fs.readFileString(launcher), `@echo off\r\n"${targetEntryPath}" %*`);
      assert.equal(yield* fs.readFileString(wrapper), wrapped);
    }).pipe(Effect.scoped, Effect.provideService(HostProcess.Platform, "win32")),
  );

  it.effect("leaves a plain copy or a foreign symlink alone", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "yunoo-update-" });
      const newExe = path.join(root, "runtime/versions/2.0.0/yunoo");
      const copy = path.join(root, "copy/yunoo");
      const foreign = path.join(root, "foreign/yunoo");
      const elsewhere = path.join(root, "elsewhere/yunoo");
      const otherHome = path.join(root, "other/runtime/versions/1.0.0/yunoo");
      const otherLauncher = path.join(root, "other/bin/yunoo");
      for (const file of [newExe, copy, elsewhere, otherHome]) {
        yield* fs.makeDirectory(path.dirname(file), { recursive: true });
        yield* fs.writeFileString(file, "");
      }
      yield* fs.makeDirectory(path.dirname(foreign), { recursive: true });
      yield* fs.symlink(elsewhere, foreign);
      yield* fs.makeDirectory(path.dirname(otherLauncher), { recursive: true });
      yield* fs.symlink(otherHome, otherLauncher);

      for (const launchedAs of [copy, foreign, otherLauncher, undefined]) {
        const repointed = yield* repointLauncher({
          launchedAs,
          baseDir: root,
          targetEntryPath: newExe,
        });
        assert.equal(repointed._tag, "None", launchedAs ?? "undefined");
      }
      assert.equal(yield* fs.readLink(foreign), elsewhere);
      assert.equal(yield* fs.readLink(otherLauncher), otherHome);
    }).pipe(Effect.scoped, Effect.provideService(HostProcess.Platform, "linux")),
  );
});
