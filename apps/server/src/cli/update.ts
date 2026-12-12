import { REPOSITORY_URL } from "@yunoo/contracts";
import * as HostProcess from "@yunoo/shared/HostProcess";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { Command } from "effect/cli";

import { generatedWindowsShimTarget, windowsShimTarget } from "../cloud/pinnedRuntime.ts";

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

const UPDATE_FROM_SOURCE = [
  `Download the latest release from ${REPOSITORY_URL}/releases/latest, or update from source:`,
  "",
  `In your clone of ${REPOSITORY_URL}:`,
  "  git pull",
  "  vp i",
  "  vp run build",
  "",
  "Then restart yunoo. During development, `vp run dev` picks up the new code on its own.",
].join("\n");

export const updateCommand = Command.make("update").pipe(
  Command.withDescription("Explain how to update yunoo: rebuild it from the repository."),
  Command.withHandler(() => Console.log(UPDATE_FROM_SOURCE)),
);
