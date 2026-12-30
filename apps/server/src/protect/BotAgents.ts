/**
 * Keeps the agents bots run (BOTS_AGENTS) up to date while protection is on: the owner's copies
 * update by themselves, these can't, as bots may not write there. `yunoo protect` installs them.
 */
// @effect-diagnostics nodeBuiltinImport:off -- a link Windows lets anyone make, which FileSystem doesn't.
import * as NodeFSP from "node:fs/promises";

import { compareSemverVersions } from "@yunoo/shared/semver";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Schedule from "effect/Schedule";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ModelManifest from "../provider/ModelManifest.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  AGENT_DRIVERS,
  AgentReleaseError,
  BOTS_AGENT_LIST,
  BOTS_AGENT_NAMES,
  lookupRelease,
  stageRelease,
} from "./agentReleases.ts";
import { readProtectState } from "./BotAccount.ts";
import {
  AGENT_INSTALL_SCRIPT,
  AGENT_PROGRAMS,
  AGENT_TRY_SCRIPT,
  AGENTS_USED_SCRIPT,
  BOTS_AGENTS,
  type BotsAgent,
  onWindows,
} from "./scripts.ts";
import { asBots, releaseTargets } from "./system.ts";

const CHECK_INTERVAL_MS = 24 * 60 * 60_000;
/** A download left by a server that stopped, or one still going on for another server. */
export const STAGING_PREFIX = ".new.";
const STAGING_STALE_MS = 24 * 60 * 60_000;

/** The version of `agent` bots start now, if it is there. */
export const installedVersion = Effect.fn("protect.installedVersion")(function* (
  agent: BotsAgent,
  root: string = BOTS_AGENTS,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const current = path.join(root, agent, "current");
  // On Windows the link names the whole path.
  const version = yield* fs.readLink(current).pipe(Effect.map(path.basename), Effect.option);
  const isThere = yield* fs
    .exists(path.join(current, AGENT_PROGRAMS[agent]))
    .pipe(Effect.orElseSucceed(() => false));
  return isThere ? version : Option.none<string>();
});

/** What AGENT_INSTALL_SCRIPT does, for Windows, which only links folders by their whole path. */
export const installAgent = Effect.fn("protect.installAgent")(function* (
  root: string,
  agent: BotsAgent,
  version: string,
  staging: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const to = path.join(root, agent);
  const current = path.join(to, "current");
  yield* fs.makeDirectory(to, { recursive: true });
  if (yield* fs.exists(path.join(to, version))) {
    yield* fs.rename(path.join(to, version), path.join(staging, agent, "replaced"));
  }
  yield* fs.rename(path.join(staging, agent, version), path.join(to, version));
  // A link can't take another's place there: one made ready first leaves the shortest gap.
  const next = path.join(staging, agent, "current");
  yield* Effect.tryPromise({
    try: () => NodeFSP.symlink(path.join(to, version), next, "junction"),
    catch: (cause) =>
      PlatformError.systemError({
        _tag: "Unknown",
        module: "BotAgents",
        method: "symlink",
        cause,
      }),
  });
  yield* fs.remove(current, { force: true });
  yield* fs.rename(next, current);
});

export const make = Effect.fn("BotAgents.make")(function* (root: string = BOTS_AGENTS) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const manifests = yield* ModelManifest.ModelManifest;
  const settings = yield* ServerSettings.ServerSettingsService;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const checkedAt = new Map<BotsAgent, number>();
  // One that didn't start here isn't downloaded again by this server.
  const refused = new Set<string>();

  const asAccount = (account: string, script: string, args: ReadonlyArray<string>) =>
    runner.run({ ...asBots(account, script, args), timeout: "2 minutes" });
  const asOwner = (script: string, args: ReadonlyArray<string>) =>
    runner.run({
      command: "/bin/sh",
      args: ["-c", script, "yunoo-agents", ...args],
      timeout: "5 minutes",
    });

  /** Versions replaced since, that no process of the bots' runs any more, and old downloads. */
  const prune = Effect.fn("BotAgents.prune")(function* (account: string) {
    const used = yield* asAccount(account, AGENTS_USED_SCRIPT, []);
    if (used.code !== 0) return;
    const running = used.stdout.split("\n");
    for (const agent of BOTS_AGENT_LIST) {
      const current = yield* installedVersion(agent, root);
      if (Option.isNone(current)) continue;
      const folder = path.join(root, agent);
      for (const version of yield* fs.readDirectory(folder)) {
        if (version === "current" || version === current.value) continue;
        const at = path.join(folder, version);
        if (running.some((program) => program.startsWith(`${at}${path.sep}`))) continue;
        yield* fs.remove(at, { recursive: true, force: true });
      }
    }
    const now = yield* Clock.currentTimeMillis;
    for (const name of yield* fs.readDirectory(root)) {
      if (!name.startsWith(STAGING_PREFIX)) continue;
      const at = path.join(root, name);
      const { mtime } = yield* fs.stat(at);
      if (Option.isSome(mtime) && now - mtime.value.getTime() < STAGING_STALE_MS) continue;
      yield* fs.remove(at, { recursive: true, force: true });
    }
  });

  const update = Effect.fn("BotAgents.update")(function* (account: string, agent: BotsAgent) {
    const targets = yield* releaseTargets;
    if (targets === undefined) return;
    const installed = Option.getOrUndefined(yield* installedVersion(agent, root));
    const manifest = yield* manifests.current;
    const works =
      installed !== undefined &&
      ModelManifest.providerCompatibility(manifest, AGENT_DRIVERS[agent], installed)?.status ===
        "supported";
    const { enableProviderUpdateChecks } = yield* settings.getSettings;
    if (works && !enableProviderUpdateChecks) return;
    const release = yield* lookupRelease(agent, targets[agent], manifest);
    if (works && compareSemverVersions(release.version, installed) <= 0) return;
    const id = `${agent} ${release.version}`;
    if (release.version === installed || refused.has(id)) return;
    const staging = yield* fs.makeTempDirectoryScoped({ directory: root, prefix: STAGING_PREFIX });
    yield* stageRelease(release, staging);
    // On Windows, files take the rights of the folder they are made in.
    const isReadable =
      onWindows || (yield* asOwner('chmod -R u+rwX,go+rX,go-w "$1"', [staging])).code === 0;
    const program = path.join(staging, agent, release.version, AGENT_PROGRAMS[agent]);
    const tried = yield* asAccount(account, AGENT_TRY_SCRIPT, [program]);
    if (!isReadable || tried.code !== 0) {
      refused.add(id);
      return yield* new AgentReleaseError({
        reason: `${BOTS_AGENT_NAMES[agent]} ${release.version} doesn't start as ${account}.`,
      });
    }
    const isTaken = onWindows
      ? yield* installAgent(root, agent, release.version, staging).pipe(Effect.as(true))
      : (yield* asOwner(AGENT_INSTALL_SCRIPT, [root, agent, release.version, staging])).code === 0;
    if (!isTaken) {
      return yield* new AgentReleaseError({
        reason: `${BOTS_AGENT_NAMES[agent]} ${release.version} could not be put in ${root}.`,
      });
    }
    yield* Effect.logInfo(`Bots now run ${BOTS_AGENT_NAMES[agent]} ${release.version}.`);
  }, Effect.scoped);

  /** Once a day for each agent, or an hour after a check that failed; bots go on with what is there. */
  const check = Effect.gen(function* () {
    const state = yield* readProtectState(stateDir);
    if (Option.isNone(state) || !(yield* fs.exists(root))) return;
    const { account } = state.value;
    const now = yield* Clock.currentTimeMillis;
    const due = BOTS_AGENT_LIST.filter(
      (agent) => now - (checkedAt.get(agent) ?? -Infinity) >= CHECK_INTERVAL_MS,
    );
    if (due.length === 0) return;
    yield* prune(account).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not remove earlier versions of the bots' agents.", { cause }),
      ),
    );
    for (const agent of due) {
      yield* update(account, agent).pipe(
        Effect.tap(() => Effect.sync(() => checkedAt.set(agent, now))),
        Effect.catch((cause) =>
          Effect.logWarning(`Could not update the bots' ${BOTS_AGENT_NAMES[agent]}.`, { cause }),
        ),
      );
    }
  }).pipe(Effect.withSpan("BotAgents.check"));
  return { check };
});

export const layer = Layer.effectDiscard(
  make().pipe(
    Effect.flatMap(({ check }) =>
      check.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not check the bots' agents for updates.", { cause }),
        ),
        Effect.repeat(Schedule.spaced("1 hour")),
        Effect.forkScoped,
      ),
    ),
  ),
);
