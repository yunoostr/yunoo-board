import type { ProviderInstanceEnvironment } from "@yunoo/contracts";
import { stripAppImageRuntimeEnv } from "@yunoo/shared/appImageRuntimeEnv";
import * as HostProcess from "@yunoo/shared/HostProcess";
import { vendorCliInstallDirectories } from "@yunoo/shared/vendorCliInstall";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { expandHomeVariable } from "./pathExpansion.ts";
import type { ProviderAdapterV2BotSecrets } from "./ProviderAdapter.ts";

/** `env` with a bot's keys, each in place of what was inherited under its name. */
export const withBotSecrets = Effect.fnUntraced(function* (
  env: NodeJS.ProcessEnv,
  secrets: ProviderAdapterV2BotSecrets,
) {
  const names = Object.keys(secrets);
  if (names.length === 0) return env;
  // Windows reads names without regard to case: another spelling could win over the key.
  const windows = (yield* HostProcess.Platform) === "win32";
  const taken = new Set(names.map((name) => name.toUpperCase()));
  return {
    ...Object.fromEntries(
      Object.entries(env).filter(([name]) => !windows || !taken.has(name.toUpperCase())),
    ),
    ...Object.fromEntries(
      Object.entries(secrets).map(([name, value]) => [name, Redacted.value(value)]),
    ),
  };
});

/**
 * Appends the vendor CLI install folders after PATH's own entries, so a CLI yunoo just installed
 * resolves by name without a restart and never shadows the user's copy. A PATH-less env stays so.
 * Only for envs that run those CLIs. `installEnv` locates the folders when `env` is an overlay.
 */
export const withVendorCliInstallPath = Effect.fnUntraced(function* (
  env: NodeJS.ProcessEnv,
  installEnv: NodeJS.ProcessEnv = env,
) {
  const platform = yield* HostProcess.Platform;
  const windows = platform === "win32";
  const key = windows
    ? Object.keys(env).findLast((name) => name.toUpperCase() === "PATH")
    : "PATH" in env
      ? "PATH"
      : undefined;
  const current = key === undefined ? undefined : env[key];
  if (key === undefined || current === undefined) return env;
  const delimiter = windows ? ";" : ":";
  const normalize = (entry: string) => {
    const trimmed = entry.replace(/[\\/]+$/u, "");
    return windows ? trimmed.toLowerCase() : trimmed;
  };
  const present = new Set(current.split(delimiter).map(normalize));
  const missing = vendorCliInstallDirectories({
    platform,
    home: yield* HostProcess.HomeDirectory,
    env: installEnv,
  }).filter((directory) => !present.has(normalize(directory)));
  if (missing.length === 0) return env;
  return { ...env, [key]: [current, ...missing].join(delimiter) };
});

export const mergeProviderInstanceEnvironment = Effect.fn(function* (
  environment: ProviderInstanceEnvironment | undefined,
  baseEnv: NodeJS.ProcessEnv = process.env,
) {
  // Commands the agent runs inherit this env; the AppImage mount's libraries would shadow the system's.
  const hostEnv = stripAppImageRuntimeEnv(baseEnv);
  if (!environment || environment.length === 0) {
    return hostEnv;
  }

  const home = yield* HostProcess.HomeDirectory;
  const windows = (yield* HostProcess.Platform) === "win32";
  const next: NodeJS.ProcessEnv = { ...hostEnv };
  for (const variable of environment) {
    // Windows reads names without regard to case, and a child gets the first spelling in sort
    // order. Upper case sorts first, so the configured value wins even where a spawn merges the
    // parent environment back in.
    const name = windows ? variable.name.toUpperCase() : variable.name;
    if (windows) {
      for (const inherited of Object.keys(next)) {
        if (inherited.toUpperCase() === name) delete next[inherited];
      }
    }
    // An unresolved secret reference carries no value (the registry resolves it for the
    // provider), and an inherited value of the same name must not stand in for it.
    if (typeof variable.value !== "string") delete next[name];
    else next[name] = expandHomeVariable(name, variable.value, home);
  }
  return next;
});
