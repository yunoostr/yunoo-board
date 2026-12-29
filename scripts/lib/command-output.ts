import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

export class CommandFailed extends Schema.TaggedError<CommandFailed>()("CommandFailed", {
  message: Schema.String,
}) {}

/** Runs a command and returns what it printed. It fails with the command's own error output. */
export const commandOutput = Effect.fn("commandOutput")(function* (
  command: string,
  args: ReadonlyArray<string>,
  options: {
    readonly cwd?: string;
    /** Replaces the whole environment. */
    readonly env?: Readonly<Record<string, string>>;
  } = {},
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(
    ChildProcess.make(command, args, {
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      ...(options.env === undefined
        ? { extendEnv: true }
        : { env: { ...options.env }, extendEnv: false }),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    }),
  );
  const text = (stream: typeof child.stdout) => Stream.mkString(Stream.decodeText(stream));
  const [stdout, stderr, exitCode] = yield* Effect.all(
    [text(child.stdout), text(child.stderr), child.exitCode],
    { concurrency: "unbounded" },
  );
  if (exitCode !== 0) {
    return yield* new CommandFailed({
      message: `${command} ${args.join(" ")} failed (${exitCode}): ${stderr.trim()}`,
    });
  }
  return stdout;
}, Effect.scoped);
