// @effect-diagnostics nodeBuiltinImport:off -- a process of its own, which loads no more than Node.
// @effect-diagnostics globalTimers:off -- it runs no Effect.
import * as NodeChildProcess from "node:child_process";

/** How long the command has to end by itself. */
const ENDS_WITHIN_MS = 2_000;

/**
 * Runs `command` for as long as the server that asked for it lives, and says its PID. The server
 * holds this process's input open and writes nothing: it closes with the server however that one
 * ends, `kill -9` included, and the command then ends too. `tailscale` alone would outlive it.
 */
export function runFunnelGuard([command = "", ...args]: ReadonlyArray<string>) {
  // What it says goes to the server's side of `stderr`; `stdout` is for the PID.
  const child = NodeChildProcess.spawn(command, args, {
    stdio: ["ignore", 2, 2],
    windowsHide: true,
  });
  const end = () => {
    child.kill();
    setTimeout(() => child.kill("SIGKILL"), ENDS_WITHIN_MS);
  };
  process.stdin.once("end", end).once("error", end).resume();
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.once(signal, end);
  // The server may be gone before it reads the PID.
  process.stdout.on("error", () => {});
  child.once("spawn", () => process.stdout.write(`${child.pid}\n`));
  child.once("error", () => process.exit(127));
  child.once("exit", (code) => process.exit(code ?? 1));
}
