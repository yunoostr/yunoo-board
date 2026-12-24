import * as HostProcess from "@yunoo/shared/HostProcess";
import { resolveCommandPath } from "@yunoo/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

/** Why the bots' account could not start an agent, or nothing when it can. */
export interface AgentBlocked {
  readonly agent: string;
  readonly path: string;
  /** The folder or file in the way. */
  readonly blockedAt: string;
}

const OTHERS_EXECUTE = 0o001;
const OTHERS_READ_EXECUTE = 0o005;

/**
 * Where another account (the bots', which only shares a group made for projects) cannot reach a
 * file: a folder on the way it may not enter, or the file it may not read and run. An agent
 * script's interpreter must be reachable too.
 */
const blockedPath = Effect.fn("protect.blockedPath")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const real = yield* fs.realPath(file);
  for (let dir = path.dirname(real); ; dir = path.dirname(dir)) {
    const info = yield* fs.stat(dir);
    if ((info.mode & OTHERS_EXECUTE) === 0) return Option.some(dir);
    if (dir === path.dirname(dir)) break;
  }
  const info = yield* fs.stat(real);
  return (info.mode & OTHERS_READ_EXECUTE) === OTHERS_READ_EXECUTE
    ? Option.none<string>()
    : Option.some(real);
});

/**
 * `head` reads the start of a file as the owner would, never more than its `#!` line needs; a
 * file it can't read is in the way.
 */
export const blockedFor = Effect.fn("protect.blockedFor")(function* (
  file: string,
  env: NodeJS.ProcessEnv,
  head: (file: string) => Effect.Effect<Option.Option<string>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const blocked = yield* blockedPath(file);
  if (Option.isSome(blocked)) return blocked;
  const real = yield* fs.realPath(file);
  if ((yield* fs.stat(real)).type !== "File") return Option.some(real);
  // `#!/usr/bin/env node` names a program found on the PATH; `#!/path/node` a file.
  const read = yield* head(real);
  if (Option.isNone(read)) return Option.some(real);
  const start = read.value;
  if (!start.startsWith("#!")) return Option.none<string>();
  const [interpreter, first] = start.slice(2).split("\n")[0]!.trim().split(/\s+/);
  const program =
    interpreter !== undefined && interpreter.endsWith("/env") && first !== undefined
      ? yield* resolveCommandPath(first, { env })
      : interpreter;
  if (program === undefined || program === null) return Option.none<string>();
  return yield* blockedPath(program);
});

/** The agents the bots' account would start, found on the owner's PATH or set in Providers. */
export const agentsToCheck = Effect.fn("protect.agentsToCheck")(function* (
  env: NodeJS.ProcessEnv,
  configured: ReadonlyArray<string>,
) {
  const found = new Map<string, string>();
  for (const [agent, command] of [
    ["Claude Code", "claude"],
    ["Codex", "codex"],
  ] as const) {
    const resolved = yield* resolveCommandPath(command, { env }).pipe(
      Effect.provideService(HostProcess.Platform, "linux"),
    );
    if (resolved !== null) found.set(resolved, agent);
  }
  for (const binary of configured) {
    const resolved = yield* resolveCommandPath(binary, { env });
    if (resolved !== null && !found.has(resolved)) found.set(resolved, binary);
  }
  return [...found].map(([path, agent]) => ({ agent, path }));
});
