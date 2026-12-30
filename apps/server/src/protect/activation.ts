/** What turning protection on does around its administrator step, from the command and the app. */
import { compareSemverVersions } from "@yunoo/shared/semver";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import {
  AgentReleaseError,
  BOTS_AGENT_LIST,
  BOTS_AGENT_NAMES,
  lookupRelease,
  stageRelease,
} from "./agentReleases.ts";
import type { ProtectState } from "./BotAccount.ts";
import { installedVersion } from "./BotAgents.ts";
import { BOTS_ACCOUNT, onWindows } from "./scripts.ts";
import { releaseTargets } from "./system.ts";

/** Where agents wait to be installed. Not /tmp, often in memory; on Windows, the person's own. */
export const makeStagingFolder = Effect.fn("protect.makeStagingFolder")(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectoryScoped({
    ...(onWindows ? {} : { directory: "/var/tmp" }),
    prefix: "yunoo-agents-",
  });
});

/**
 * Downloads the agents bots will run into `folder`, where the machine doesn't have them or has
 * older ones. Returns whether there is anything to install. It fails before anything changed.
 */
export const stageAgents = Effect.fn("protect.stageAgents")(function* (
  folder: string,
  say: (text: string) => Effect.Effect<void>,
) {
  const targets = yield* releaseTargets;
  if (targets === undefined) {
    return yield* new AgentReleaseError({
      reason:
        "Claude Code and Codex are not published for this kind of machine, so nothing changed.",
    });
  }
  let staged = false;
  for (const agent of BOTS_AGENT_LIST) {
    const name = BOTS_AGENT_NAMES[agent];
    const installed = yield* installedVersion(agent);
    yield* Effect.gen(function* () {
      const release = yield* lookupRelease(agent, targets[agent]);
      if (
        Option.isSome(installed) &&
        compareSemverVersions(release.version, installed.value) <= 0
      ) {
        return;
      }
      const size = release.bytes === null ? "" : ` (${Math.round(release.bytes / 1024 ** 2)} MB)`;
      yield* say(`Downloading ${name} ${release.version}${size} for the bots…`);
      yield* stageRelease(release, folder);
      staged = true;
    }).pipe(
      Effect.catchTags({
        AgentReleaseError: (error) =>
          Option.isSome(installed)
            ? Effect.gen(function* () {
                const fs = yield* FileSystem.FileSystem;
                const path = yield* Path.Path;
                yield* fs
                  .remove(path.join(folder, agent), { recursive: true, force: true })
                  .pipe(Effect.ignore);
                yield* say(`${error.reason} Bots keep ${name} ${installed.value}.`);
              })
            : new AgentReleaseError({
                reason: `${error.reason} Nothing changed: try again later.`,
                cause: error,
              }),
      }),
    );
  }
  return staged;
});

/**
 * What to note once the root script, which said `out`, has turned protection on. `earlier` is what
 * was noted before: on again while on, or after an off that didn't bring every chat back, it is
 * the same activation, as the bots' chats already have their files.
 */
export const activatedState = Effect.fn("protect.activatedState")(function* (
  owner: string,
  out: string,
  earlier: Option.Option<ProtectState>,
) {
  const state: ProtectState = {
    account: BOTS_ACCOUNT,
    owner,
    systemd: /systemd=yes/.test(out),
    since:
      Option.isSome(earlier) && earlier.value.owner === owner
        ? earlier.value.since
        : DateTime.formatIso(yield* DateTime.now),
  };
  return state;
});
