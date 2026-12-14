import * as HostProcess from "@yunoo/shared/HostProcess";
import {
  CLI_RELEASE_BASE_URL_ENV,
  CLI_RELEASE_LATEST_URL,
  cliArchiveFileName,
  cliArchivePlatformKey,
} from "@yunoo/shared/cliRelease";
import * as Console from "effect/Console";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag, GlobalFlag, Prompt } from "effect/cli";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import packageJson from "../../package.json" with { type: "json" };
import * as BootService from "../cloud/bootService.ts";
import { writeLastUpdate } from "../cloud/lastUpdate.ts";
import {
  checkPinnedRuntimeVersion,
  ensurePinnedRuntimeInstalled,
  findPosixLaunchers,
  generatedWindowsShimTarget,
  isUnpublishedRelease,
  launcherOwnsVersionsDir,
  type PinnedRuntimeInstallError,
  type PinnedRuntimePreflightBlockedError,
  pinnedRuntimeVersionsDir,
  prunePinnedRuntimes,
  recordPinnedRuntimeLauncher,
  resolveLauncherPath,
  windowsShimTarget,
  writePosixLauncher,
} from "../cloud/pinnedRuntime.ts";
import {
  compareExactServiceVersions,
  decodeServiceUnit,
  isExactServiceVersion,
} from "../cloud/serviceProtocol.ts";
import * as ProcessRunner from "../processRunner.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";
import { hostShellWord } from "./invocation.ts";
import * as CliService from "./service.ts";
import { createUpdateProgress } from "./updateProgress.ts";

export class CliUpdateError extends Schema.TaggedError<CliUpdateError>()("CliUpdateError", {
  reason: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.reason;
  }
}

const UNREACHABLE = "Could not reach GitHub. Nothing changed.";
const SERVICE_NOT_RESTARTED =
  "Updated, but the service did not restart. Run yunoo service status to see why.";
const SERVICE_NOT_UPDATED =
  "Updated, but the stopped service still points at the old version. Run yunoo service status to see why.";
const UPDATES_WITH_DESKTOP_APP = [
  "This yunoo command comes with the desktop app and updates with it.",
  "Open yunoo, then Settings → Updates → Check for Updates.",
].join("\n");

const decodeLatestRelease = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ tag_name: Schema.String })),
);

/** The latest stable release, found the same way as install.sh. */
export const resolveLatestVersion = Effect.gen(function* () {
  const httpClient = yield* HttpClient.HttpClient;
  const body = yield* httpClient
    .execute(
      HttpClientRequest.get(CLI_RELEASE_LATEST_URL).pipe(
        HttpClientRequest.setHeader("Accept", "application/json"),
      ),
    )
    .pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap((response) => response.text),
      Effect.timeout(Duration.seconds(30)),
      Effect.mapError((cause) => new CliUpdateError({ reason: UNREACHABLE, cause })),
    );
  const release = yield* decodeLatestRelease(body).pipe(Effect.option);
  const version = Option.isSome(release)
    ? /^v(\d+\.\d+\.\d+)$/.exec(release.value.tag_name)?.[1]
    : undefined;
  if (version === undefined) {
    return yield* new CliUpdateError({
      reason: "GitHub did not name a latest yunoo release. Nothing changed.",
    });
  }
  return version;
});

/** Windows executables see their own path, so locate the installer shims by matching their target. */
const findWindowsShims = Effect.fn("cli.update.find_windows_shims")(function* (
  executablePath: string,
  versionsDir?: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const environment = yield* HostProcess.Environment;
  const candidates = [
    ...(environment["YUNOO_INSTALL_BIN_DIR"] ? [environment["YUNOO_INSTALL_BIN_DIR"]] : []),
    ...(environment["PATH"] ?? environment["Path"] ?? "").split(";"),
  ]
    .filter((entry) => entry.trim().length > 0)
    .map((directory) => ({
      shimPath: path.join(directory, "yunoo.cmd"),
      parseTarget: windowsShimTarget,
    }));
  if (versionsDir !== undefined) {
    const recorded = yield* fs
      .readFileString(path.join(path.dirname(versionsDir), "launchers"))
      .pipe(Effect.orElseSucceed(() => ""));
    for (const shimPath of recorded.split(/\r?\n/)) {
      if (path.isAbsolute(shimPath) && path.basename(shimPath).toLowerCase() === "yunoo.cmd") {
        candidates.push({ shimPath, parseTarget: generatedWindowsShimTarget });
      }
    }
  }
  const shims: Array<string> = [];
  const seen = new Set<string>();
  for (const { shimPath, parseTarget } of candidates) {
    const key = path.resolve(shimPath).toLowerCase();
    if (seen.has(key)) continue;
    const contents = yield* fs.readFileString(shimPath).pipe(Effect.option);
    if (Option.isNone(contents)) continue;
    const target = parseTarget(contents.value);
    if (
      target !== undefined &&
      path.resolve(target).toLowerCase() === path.resolve(executablePath).toLowerCase()
    ) {
      seen.add(key);
      shims.push(shimPath);
    }
  }
  return shims;
});

/** The first of {@link findWindowsShims}: the shim a user most likely ran. */
export const findWindowsShim = (executablePath: string, versionsDir?: string) =>
  findWindowsShims(executablePath, versionsDir).pipe(Effect.map((shims) => shims[0]));

/**
 * Only a launcher that already points into this home's `runtime/versions` tree is touched; a
 * plain copy of the executable, or a launcher for some other install, is left alone. It is
 * recorded before it moves, so prune never meets a repointed launcher it does not know about.
 */
export const repointLauncher = Effect.fn("cli.update.repoint_launcher")(function* (input: {
  readonly launchedAs: string | undefined;
  readonly baseDir: string;
  readonly targetEntryPath: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  if (input.launchedAs === undefined) return Option.none<string>();
  const versionsDir = pinnedRuntimeVersionsDir(path, input.baseDir);
  const remember = (launcher: string) =>
    recordPinnedRuntimeLauncher({ baseDir: input.baseDir, launcher }).pipe(
      Effect.mapError(
        (cause) =>
          new CliUpdateError({
            reason: `Could not record the yunoo launcher at ${launcher}.`,
            cause,
          }),
      ),
    );

  if (platform === "win32") {
    const repointed: Array<string> = [];
    for (const shimPath of yield* findWindowsShims(input.launchedAs, versionsDir)) {
      const current = yield* fs.readFileString(shimPath).pipe(Effect.option);
      // Only a shim exactly as written; an edited one is the user's own wrapper.
      const quoted = Option.isSome(current) ? generatedWindowsShimTarget(current.value) : undefined;
      if (quoted === undefined || !launcherOwnsVersionsDir(path, versionsDir, quoted)) continue;
      yield* remember(shimPath);
      yield* fs.writeFileString(shimPath, `@echo off\r\n"${input.targetEntryPath}" %*`).pipe(
        Effect.mapError(
          (cause) =>
            new CliUpdateError({
              reason: `Could not rewrite the yunoo launcher at ${shimPath}.`,
              cause,
            }),
        ),
      );
      repointed.push(shimPath);
    }
    return Option.fromNullishOr(repointed[0]);
  }

  // argv0 names the runtime, not the script that ran it, so repoint every one that runs it.
  const launchers = yield* findPosixLaunchers({ launchedAs: input.launchedAs, versionsDir });
  for (const launcher of launchers) {
    yield* remember(launcher);
    yield* writePosixLauncher({
      launcher,
      executable: input.targetEntryPath,
      exclusive: false,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new CliUpdateError({
            reason: `Could not repoint the yunoo launcher at ${launcher}.`,
            cause,
          }),
      ),
    );
  }
  return Option.fromNullishOr(launchers[0]);
});

const updateFlags = {
  ...projectLocationFlags,
  allowDowngrade: Flag.Boolean("allow-downgrade").pipe(
    Flag.withDescription("Allow moving to an older version than the one installed."),
    Flag.withDefault(false),
  ),
  yes: Flag.Boolean("yes").pipe(
    Flag.withAlias("y"),
    Flag.withDescription("Update without asking. Required outside a terminal."),
    Flag.withDefault(false),
  ),
};

const versionArgument = Argument.String("version").pipe(
  Argument.withDescription(
    "Exact version to install, such as 0.2.0. Defaults to the latest release.",
  ),
  Argument.optional,
);

export const updateCommand = Command.make("update", {
  ...updateFlags,
  version: versionArgument,
}).pipe(
  Command.withDescription(
    "Update yunoo to the latest GitHub release and restart its background service. Exits 1 when nothing could be updated.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const logLevel = yield* GlobalFlag.LogLevel;
      const config = yield* resolveCliAuthConfig(flags, logLevel);
      yield* runUpdate({
        baseDir: config.baseDir,
        logsDir: config.logsDir,
        currentVersion: packageJson.version,
        // Only the desktop app's Electron runs the bundled CLI; install.sh's is a Node executable.
        bundledWithDesktopApp: process.versions.electron !== undefined,
        requestedVersion: Option.getOrUndefined(flags.version),
        allowDowngrade: flags.allowDowngrade,
        assumeYes: flags.yes,
        serviceFor: (cliVersion) =>
          BootService.layer({ baseDir: config.baseDir, logsDir: config.logsDir, cliVersion }),
      }).pipe(
        Effect.provide(
          Layer.mergeAll(CliService.layer(config), ProcessRunner.layer, FetchHttpClient.layer),
        ),
        Effect.catchTags({
          CliUpdateError: (error) =>
            Console.error(error.reason).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  process.exitCode = 1;
                }),
              ),
            ),
        }),
      );
    }),
  ),
);

const describeInstallFailure = (
  error: PinnedRuntimeInstallError | PinnedRuntimePreflightBlockedError,
  input: {
    readonly version: string;
    readonly platform: NodeJS.Platform;
    readonly arch: string;
    readonly fromGithub: boolean;
  },
) => {
  if (error._tag === "PinnedRuntimePreflightBlockedError")
    return `${error.reason} Nothing changed.`;
  const { step, httpStatus } = error;
  const platformKey = cliArchivePlatformKey(input.platform, input.arch);
  if (platformKey === undefined || isUnpublishedRelease(error)) {
    return `There is no yunoo ${input.version} for ${input.platform}-${input.arch}. Nothing changed.`;
  }
  if (step === "verifying the yunoo release archive checksum") {
    return `Checksum mismatch for ${cliArchiveFileName(input.version, platformKey)}. Nothing changed.`;
  }
  if (input.fromGithub && httpStatus === undefined && step.startsWith("downloading")) {
    return UNREACHABLE;
  }
  return `Could not install yunoo ${input.version} while ${step}. Nothing changed.`;
};

export const runUpdate = Effect.fn("cli.update.run")(function* (input: {
  readonly baseDir: string;
  readonly logsDir: string;
  readonly currentVersion: string;
  readonly bundledWithDesktopApp: boolean;
  readonly requestedVersion: string | undefined;
  readonly allowDowngrade: boolean;
  readonly assumeYes: boolean;
  /** The service manager that installs `cliVersion`, since the running one installs only itself. */
  readonly serviceFor: (cliVersion: string) => ReturnType<typeof BootService.layer>;
}) {
  if (input.bundledWithDesktopApp) {
    yield* Console.log(UPDATES_WITH_DESKTOP_APP);
    return;
  }
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const platform = yield* HostProcess.Platform;
  const arch = yield* HostProcess.Architecture;
  const environment = yield* HostProcess.Environment;
  const httpClient = yield* HttpClient.HttpClient;
  const service = yield* BootService.BootService;

  const requested = input.requestedVersion?.replace(/^v/, "");
  if (requested !== undefined && !isExactServiceVersion(requested)) {
    return yield* new CliUpdateError({
      reason: `'${input.requestedVersion}' is not a yunoo version, such as 0.2.0.`,
    });
  }
  const targetVersion = requested ?? (yield* resolveLatestVersion);

  const status = yield* service.status.pipe(
    Effect.mapError(
      (cause) =>
        new CliUpdateError({
          reason: `Could not read the service status: ${cause.message} Nothing changed.`,
          cause,
        }),
    ),
  );
  // Service names are per user, so another home's unit belongs to a different install.
  const serviceVersion =
    status.installed && status.installedBaseDir !== undefined && status.otherBaseDir === undefined
      ? status.installedVersion
      : undefined;
  const serviceBehind = serviceVersion !== undefined && serviceVersion !== targetVersion;
  if (targetVersion === input.currentVersion && !serviceBehind) {
    yield* Console.log(`yunoo ${targetVersion} is up to date.`);
    return;
  }
  const newestInstalled =
    serviceVersion !== undefined &&
    compareExactServiceVersions(serviceVersion, input.currentVersion) > 0
      ? serviceVersion
      : input.currentVersion;
  if (!input.allowDowngrade && compareExactServiceVersions(targetVersion, newestInstalled) < 0) {
    return yield* new CliUpdateError({
      reason: `yunoo ${targetVersion} is older than the installed ${newestInstalled}. Pass --allow-downgrade to install it anyway. Nothing changed.`,
    });
  }

  const from =
    (targetVersion === input.currentVersion ? serviceVersion : undefined) ?? input.currentVersion;
  if (!input.assumeYes) {
    if (!(process.stdin.isTTY && process.stdout.isTTY)) {
      return yield* new CliUpdateError({
        reason: "Not a terminal, so nothing changed. Rerun with --yes to update from a script.",
      });
    }
    const confirmed = yield* Prompt.run(
      Prompt.Confirm({
        message: `Update yunoo ${from} to ${targetVersion}? Running agent turns will stop.`,
        initial: true,
        placeholder: { defaultConfirm: "[Y/n]" },
      }),
    ).pipe(Effect.catchTags({ QuitError: () => Effect.succeed(false) }));
    if (!confirmed) {
      yield* Console.log("Nothing changed.");
      return;
    }
  }

  const record = (ok: boolean, message: string) =>
    writeLastUpdate(input.baseDir, { from, to: targetVersion, ok, message }).pipe(
      Effect.ignore({ log: true }),
    );
  const done = yield* Effect.gen(function* () {
    const releaseBaseUrl = environment[CLI_RELEASE_BASE_URL_ENV]?.trim() || undefined;
    const progress = createUpdateProgress();
    const runtime = yield* ensurePinnedRuntimeInstalled({
      onProgress: progress.report,
      baseDir: input.baseDir,
      version: targetVersion,
      fs,
      path,
      runner,
      httpClient,
      platform,
      arch,
      releaseBaseUrl,
      validate: checkPinnedRuntimeVersion(runner, targetVersion),
    }).pipe(
      Effect.ensuring(Effect.sync(progress.finish)),
      Effect.mapError(
        (cause) =>
          new CliUpdateError({
            reason: describeInstallFailure(cause, {
              version: targetVersion,
              platform,
              arch,
              fromGithub: releaseBaseUrl === undefined,
            }),
            cause,
          }),
      ),
    );

    const launchedAs = (yield* HostProcess.IsExecutable) ? yield* resolveLauncherPath : undefined;
    const repointed = yield* repointLauncher({
      launchedAs,
      baseDir: input.baseDir,
      targetEntryPath: runtime.entryPath,
    });

    let handedOff = false;
    // A service stopped on purpose stays stopped; it starts on the new version next time.
    const serviceRunning = status.problems?.includes("service-stopped") !== true;
    if (serviceVersion !== undefined && serviceBehind) {
      progress.status(serviceRunning ? "Restarting the service..." : "Updating the service...");
      const plan = yield* BootService.BootService.pipe(
        Effect.flatMap((target) =>
          target.install({ allowDowngrade: input.allowDowngrade, start: serviceRunning }),
        ),
        Effect.provide(input.serviceFor(targetVersion)),
        Effect.ensuring(Effect.sync(progress.finish)),
        Effect.mapError(
          (cause) =>
            new CliUpdateError({
              reason: serviceRunning ? SERVICE_NOT_RESTARTED : SERVICE_NOT_UPDATED,
              cause,
            }),
        ),
      );
      handedOff = plan.handedOff === true;
    }

    // A handed-off install rewrites the unit later; prune on the next update instead.
    if (!handedOff) {
      // A stopped service's unit still names the launcher runtime it will start.
      const unit = yield* fs
        .readFile(status.unitPath)
        .pipe(Effect.map(decodeServiceUnit), Effect.option);
      yield* prunePinnedRuntimes({
        baseDir: input.baseDir,
        keep: [input.currentVersion, targetVersion],
        references: Option.toArray(Option.flatMapNullishOr(unit, BootService.bootServiceProgramOf)),
      }).pipe(Effect.ignore({ log: true }));
    }

    const done = handedOff
      ? `Updated to yunoo ${targetVersion}. The service restarts in the background.`
      : `Updated to yunoo ${targetVersion}.`;
    yield* Console.log(done);
    if (serviceBehind && !serviceRunning) {
      yield* Console.log("The service is stopped; start it with yunoo service restart.");
    }
    if (Option.isNone(repointed)) {
      // Command Prompt and PowerShell share no quoted form, so Windows keeps the bare path.
      const entry =
        platform === "win32" ? runtime.entryPath : hostShellWord(platform, runtime.entryPath);
      yield* Console.log(`Run ${entry} to use it.`);
    }
    return done;
  }).pipe(Effect.tapError((error) => record(false, error.message)));
  yield* record(true, done);
});
