import * as Effect from "effect/Effect";
import * as PlatformError from "effect/PlatformError";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";

/** A connected node named box.tail1234.ts.net whose tailnet has HTTPS certificates on. */
export const TAILSCALE_STATUS = {
  BackendState: "Running",
  Self: { DNSName: "box.tail1234.ts.net.", TailscaleIPs: ["100.64.0.1"], CapMap: { https: null } },
};

/** Serve status with a root route on HTTPS port 443 to `proxy`. */
export const serveStatus = (proxy: string) => ({
  Web: { "box.tail1234.ts.net:443": { Handlers: { "/": { Proxy: proxy } } } },
});

export interface FakeTailscale {
  readonly status: object;
  readonly serve: object | null;
  /** `tailscale debug prefs`. */
  readonly prefs: object;
  /** Every command that changes Serve exits 1. */
  readonly serveFails?: boolean;
  /** The arguments of each command that changes Serve. */
  readonly changes: Array<ReadonlyArray<string>>;
}

const exited = (
  exitCode: Effect.Effect<ChildProcessSpawner.ExitCode>,
  stdout: Stream.Stream<Uint8Array>,
) =>
  ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode,
    exitStatus: Effect.map(exitCode, (code) => ({ _tag: "Exited", code })),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    unref: Effect.succeed(Effect.void),
    stdin: Sink.drain,
    stdout,
    stderr: Stream.empty,
    all: stdout,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
  });

/**
 * Answers the one login-shell lookup with the binaries of `found`, or never when it is `"hangs"`,
 * and `tailscale` from `tailscale`, which is not installed when undefined.
 */
export const loginShell = (
  found: ReadonlyArray<string> | "hangs",
  tailscale?: FakeTailscale,
  groups?: string,
) =>
  ChildProcessSpawner.make((command) => {
    const { command: program, args } = command as unknown as {
      readonly command: string;
      readonly args: ReadonlyArray<string>;
    };
    const notFound = Effect.fail(
      PlatformError.systemError({ _tag: "NotFound", module: "test", method: "spawn" }),
    );
    if (program === "tailscale") {
      if (tailscale === undefined) return notFound;
      const read =
        args[0] === "status"
          ? tailscale.status
          : args[0] === "debug"
            ? tailscale.prefs
            : args[0] === "serve" && args[1] === "status"
              ? tailscale.serve
              : undefined;
      if (read === undefined) tailscale.changes.push(args);
      const fails = read === undefined && tailscale.serveFails === true;
      return Effect.succeed(
        exited(
          Effect.succeed(ChildProcessSpawner.ExitCode(fails ? 1 : 0)),
          Stream.make(new TextEncoder().encode(read === undefined ? "" : JSON.stringify(read))),
        ),
      );
    }
    if (program === "id") {
      return groups === undefined
        ? notFound
        : Effect.succeed(
            exited(
              Effect.succeed(ChildProcessSpawner.ExitCode(0)),
              Stream.make(new TextEncoder().encode(groups)),
            ),
          );
    }
    if (program !== "sh" || args[0] !== "-lc") return notFound;
    const exitCode =
      found === "hangs" ? Effect.never : Effect.succeed(ChildProcessSpawner.ExitCode(0));
    const stdout =
      found === "hangs"
        ? Stream.never
        : Stream.make(
            new TextEncoder().encode(
              args
                .slice(4)
                .filter((binary) => found.includes(binary))
                .map((binary) => `${binary}\n`)
                .join(""),
            ),
          );
    return Effect.succeed(exited(exitCode, stdout));
  });
