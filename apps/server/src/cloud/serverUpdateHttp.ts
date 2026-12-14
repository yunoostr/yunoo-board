// @effect-diagnostics nodeBuiltinImport:off
// The update must outlive this server; scoped ChildProcess kills children on exit.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

import {
  AuthEnvironmentMaintainScope,
  EnvironmentAuthenticatedPrincipal,
  EnvironmentHttpApi,
} from "@yunoo/contracts";
import { CLI_RELEASE_BASE_URL_ENV } from "@yunoo/shared/cliRelease";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient } from "effect/http";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import packageJson from "../../package.json" with { type: "json" };
import { annotateEnvironmentRequest } from "../auth/http.ts";
import { resolveLatestVersion } from "../cli/update.ts";
import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import { BOOT_SERVICE_LOG_FILE } from "./bootService.ts";
import { readLastUpdate } from "./lastUpdate.ts";
import * as ServiceLauncherClient from "./serviceLauncherClient.ts";
import { compareExactServiceVersions, SERVICE_UNIT_ENV } from "./serviceProtocol.ts";

// A run that never wrote its result (killed, machine rebooted) stops blocking a retry after this.
const UPDATE_IN_PROGRESS_FOR = Duration.minutes(15);

const requireMaintain = Effect.gen(function* () {
  const session = yield* EnvironmentAuthenticatedPrincipal;
  if (!session.scopes.has(AuthEnvironmentMaintainScope)) {
    return yield* Effect.fail({ error: "forbidden" as const });
  }
});

/**
 * Starts `yunoo update <version> --yes` outside the service, since stopping the service stops
 * everything it started. The command writes `runtime/last-update.json` when it ends.
 */
const startDetachedUpdate = Effect.fn("cloud.server_update.start")(function* (input: {
  readonly version: string;
  readonly baseDir: string;
  readonly logPath: string;
}) {
  const platform = yield* HostProcess.Platform;
  const environment = yield* HostProcess.Environment;
  const executablePath = yield* HostProcess.ExecutablePath;
  const isExecutable = yield* HostProcess.IsExecutable;
  const argv = yield* HostProcess.Arguments;
  const command = [
    executablePath,
    ...(isExecutable ? [] : [argv[1] ?? ""]),
    "update",
    input.version,
    "--yes",
    "--base-dir",
    input.baseDir,
  ];
  const passedEnvironment = {
    // Task Scheduler stops every process the task started, so on Windows the update stays
    // "inside the service" and lets bootService hand the restart to the scheduler.
    ...(platform === "win32" ? {} : { [SERVICE_UNIT_ENV]: "" }),
    ...Object.fromEntries(
      [CLI_RELEASE_BASE_URL_ENV, "YUNOO_INSTALL_BIN_DIR"].flatMap((name) => {
        const value = environment[name];
        return value === undefined ? [] : [[name, value]];
      }),
    ),
  };

  if (platform === "linux") {
    const runner = yield* ProcessRunner.ProcessRunner;
    yield* runner.run({
      command: "systemd-run",
      args: [
        "--user",
        "--collect",
        "--quiet",
        `--property=StandardOutput=append:${input.logPath}`,
        `--property=StandardError=append:${input.logPath}`,
        ...Object.entries(passedEnvironment).map(([name, value]) => `--setenv=${name}=${value}`),
        // systemd expands $VAR in arguments (not in the executable path).
        ...command.map((part, index) => (index === 0 ? part : part.replaceAll("$", "$$$$"))),
      ],
      timeout: Duration.seconds(30),
    });
    return;
  }

  // launchd and Task Scheduler stop the service's process group, which a new session leaves.
  yield* Effect.sync(() => {
    const log = NodeFS.openSync(input.logPath, "a");
    try {
      NodeChildProcess.spawn(command[0]!, command.slice(1), {
        detached: true,
        stdio: ["ignore", log, log],
        windowsHide: true,
        env: { ...environment, ...passedEnvironment },
      }).unref();
    } finally {
      NodeFS.closeSync(log);
    }
  });
});

export const layer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "serverUpdate",
  Effect.fnUntraced(function* (handlers) {
    const config = yield* ServerConfig.ServerConfig;
    const launcher = yield* ServiceLauncherClient.ServiceLauncherClient;
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const httpClient = yield* HttpClient.HttpClient;
    const runner = yield* ProcessRunner.ProcessRunner;
    const provide = <A, E>(
      effect: Effect.Effect<
        A,
        E,
        FileSystem.FileSystem | Path.Path | HttpClient.HttpClient | ProcessRunner.ProcessRunner
      >,
    ) =>
      effect.pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.provideService(ProcessRunner.ProcessRunner, runner),
      );
    const startedAt = yield* Ref.make<number | undefined>(undefined);
    const logPath = path.join(config.logsDir, BOOT_SERVICE_LOG_FILE);

    return handlers
      .handle(
        "status",
        Effect.fn("environment.serverUpdate.status")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireMaintain;
          return {
            version: packageJson.version,
            lastUpdate: yield* provide(readLastUpdate(config.baseDir)),
          };
        }),
      )
      .handle(
        "update",
        Effect.fn("environment.serverUpdate.update")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireMaintain;
          if (config.mode === "desktop") {
            return yield* Effect.fail({ error: "desktop-managed" as const });
          }
          if (!launcher.managed) {
            return yield* Effect.fail({ error: "not-a-service" as const });
          }
          const previous = yield* Ref.get(startedAt);
          const now = yield* Clock.currentTimeMillis;
          if (previous !== undefined) {
            const lastUpdate = yield* provide(readLastUpdate(config.baseDir));
            const finished = lastUpdate !== null && Date.parse(lastUpdate.at) >= previous;
            const stale = now - previous > Duration.toMillis(UPDATE_IN_PROGRESS_FOR);
            if (!finished && !stale) {
              return yield* Effect.fail({ error: "in-progress" as const });
            }
          }

          const from = packageJson.version;
          const to =
            args.payload.version ??
            (yield* provide(resolveLatestVersion).pipe(
              Effect.mapError(() => ({ error: "github-unreachable" as const })),
            ));
          if (compareExactServiceVersions(to, from) <= 0) {
            return yield* Effect.fail({ error: "up-to-date" as const });
          }

          yield* Effect.logInfo("Updating yunoo at a client's request.", { from, to });
          yield* provide(
            startDetachedUpdate({ version: to, baseDir: config.baseDir, logPath }),
          ).pipe(Effect.orDie);
          yield* Ref.set(startedAt, now);
          return { from, to };
        }),
      );
  }),
);
