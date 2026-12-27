import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { legacyOwnerStartTimeCommand } from "../legacyServerOwner.ts";

/** A process this server launched. A PID is given again to others; with its start, it is not. */
export interface LaunchedProcess {
  readonly pid: number;
  readonly identity: string;
}

/** When the process `pid` started, as this system says it; undefined when there is none. */
export const processIdentity = Effect.fn("process.identity")(function* (pid: number) {
  const platform = yield* HostProcess.Platform;
  if (platform === "linux") {
    const fileSystem = yield* FileSystem.FileSystem;
    const read = Effect.all([
      fileSystem.readFileString(`/proc/${pid}/stat`),
      fileSystem.readFileString("/proc/sys/kernel/random/boot_id"),
    ]);
    return yield* read.pipe(
      Effect.map(([stat, boot]) => {
        // The name comes second, in parentheses, and may hold spaces.
        const fields = stat
          .slice(stat.lastIndexOf(")") + 2)
          .trim()
          .split(/\s+/);
        return fields[0] === "Z" || fields[19] === undefined
          ? undefined
          : `${boot.trim()}:${fields[19]}`;
      }),
      Effect.orElseSucceed(() => undefined),
    );
  }
  const environment = yield* HostProcess.Environment;
  const { command, args, env } = legacyOwnerStartTimeCommand(pid, platform, environment);
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  return yield* spawner
    .string(ChildProcess.make(command, args, { env, extendEnv: true, stderr: "ignore" }))
    .pipe(
      Effect.timeout("10 seconds"),
      Effect.map((started) => started.trim() || undefined),
      Effect.orElseSucceed(() => undefined),
    );
});

const signal = (pid: number, name: "SIGTERM" | "SIGKILL") =>
  Effect.sync(() => {
    try {
      process.kill(pid, name);
    } catch {}
  });

/** Ends `launched`, unless its PID is another's by now. False when it still runs after that. */
export const endLaunched = Effect.fn("process.endLaunched")(function* (launched: LaunchedProcess) {
  const isRunning = Effect.map(
    processIdentity(launched.pid),
    (identity) => identity === launched.identity,
  );
  for (const name of ["SIGTERM", "SIGKILL"] as const) {
    if (!(yield* isRunning)) return true;
    yield* signal(launched.pid, name);
    for (let look = 0; look < 10; look++) {
      yield* Effect.sleep("200 millis");
      if (!(yield* isRunning)) return true;
    }
  }
  return false;
});
