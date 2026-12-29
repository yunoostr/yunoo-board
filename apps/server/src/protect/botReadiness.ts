import {
  type Bot,
  ClaudeSettings,
  CodexSettings,
  defaultInstanceIdForDriver,
  type ModelSelection,
  ProviderDriverKind,
  type ProviderInstanceConfig,
  type ProviderInstanceConfigMap,
  ProviderInstanceId,
} from "@yunoo/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Agents bots run under protection. */
const PROTECTED_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent", "codex"]);
export const runsProtected = (driver: string) => PROTECTED_DRIVERS.has(driver);

const SIGN_IN_VARIABLE =
  /^(?:(?:ANTHROPIC|OPENAI|CODEX|AZURE_OPENAI)_(?:\w+_)?(?:KEY|TOKEN|URL|ENDPOINT|HEADERS)|CLAUDE_CODE_(?:OAUTH_\w+|USE_\w+)|AWS_(?:ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN|BEARER_TOKEN_BEDROCK))$/i;
/** Whether a variable signs an agent in or sends it to another address: the owner's alone. */
export const isSignInVariable = (name: string) => SIGN_IN_VARIABLE.test(name);

/** Why a protected bot can't run on a provider instance, or nothing when it can. */
export type BotBlocked =
  | { readonly reason: "agent"; readonly driver: string }
  | { readonly reason: "signIn"; readonly variable: string };

export const blockedInstance = (
  instance: Pick<ProviderInstanceConfig, "driver" | "environment">,
): BotBlocked | undefined => {
  if (!runsProtected(instance.driver)) return { reason: "agent", driver: instance.driver };
  const variable = instance.environment?.find(
    // A value kept as a secret is saved as an empty one, marked so.
    ({ name, value, valueRedacted }) =>
      isSignInVariable(name) && (value !== "" || valueRedacted === true),
  );
  return variable === undefined ? undefined : { reason: "signIn", variable: variable.name };
};

// Settings of a provider that a protected bot goes without (see botsProvider.ts), as Settings
// names them; undefined for the two it takes and for Yunoo's own note of how it set Codex up.
const CLAUDE_SETTINGS: Readonly<Record<keyof ClaudeSettings, string | undefined>> = {
  enabled: undefined,
  customModels: undefined,
  binaryPath: "binary path",
  homePath: "home folder",
  launchArgs: "launch arguments",
  autoCompactWindow: "auto-compact",
  idleCompaction: "idle compaction",
};
const CODEX_SETTINGS: Readonly<Record<keyof CodexSettings, string | undefined>> = {
  enabled: undefined,
  setupMode: undefined,
  customModels: undefined,
  binaryPath: "binary path",
  homePath: "home folder",
  shadowHomePath: "shadow home",
  launchArgs: "launch arguments",
};
const decodeClaude = Schema.decodeUnknownOption(ClaudeSettings);
const decodeCodex = Schema.decodeUnknownOption(CodexSettings);
/** An instance's settings, one entry each; none when they don't read. */
const settingsOf = ({ driver, config }: Pick<ProviderInstanceConfig, "driver" | "config">) =>
  Object.entries(
    (driver === "codex"
      ? Option.getOrUndefined(decodeCodex(config ?? {}))
      : Option.getOrUndefined(decodeClaude(config ?? {}))) ?? {},
  );

/** The names, never the values, of what is set on an instance and doesn't apply to a protected bot. */
const settingsLeftOut = (
  instance: Pick<ProviderInstanceConfig, "driver" | "environment" | "config">,
): ReadonlyArray<string> => {
  const names: Readonly<Record<string, string | undefined>> =
    instance.driver === "codex" ? CODEX_SETTINGS : CLAUDE_SETTINGS;
  const defaults = new Map(settingsOf({ driver: instance.driver }));
  return [
    ...settingsOf(instance).flatMap(([key, value]) => {
      const name = names[key];
      return name === undefined || value === defaults.get(key) ? [] : [name];
    }),
    ...((instance.environment ?? []).length === 0 ? [] : ["variables"]),
  ];
};

/** An instance as saved, or the one Yunoo has without any setting: named after its driver. */
const savedInstance = (
  instances: ProviderInstanceConfigMap,
  id: ProviderInstanceId,
): Pick<ProviderInstanceConfig, "driver" | "environment" | "config"> =>
  instances[id] ?? { driver: ProviderDriverKind.make(id) };

export const blockedText = (blocked: BotBlocked) =>
  blocked.reason === "agent"
    ? `it runs on ${blocked.driver}, and with protection bots run on Claude Code and Codex only`
    : `its provider has a key or an address of yours (${blocked.variable}), which bots don't get: with protection they use their own sign-in`;

interface BotsSettings {
  readonly providerInstances: ProviderInstanceConfigMap;
  readonly defaultModelSelection: ModelSelection | null;
}

/**
 * What each bot runs on under protection: why it can't, or what of its provider's settings it goes
 * without. A bot without a model of its own counts with the default one; a project's own default
 * is only known as its task starts.
 */
export const botReadiness = (
  bots: ReadonlyArray<Pick<Bot, "id" | "name" | "model">>,
  settings: BotsSettings,
) =>
  bots.map(({ id, name, model }) => {
    const instanceId =
      (model ?? settings.defaultModelSelection)?.instanceId ??
      defaultInstanceIdForDriver(ProviderDriverKind.make("claudeAgent"));
    const instance = savedInstance(settings.providerInstances, instanceId);
    const blocked = blockedInstance(instance);
    const leftOut = blocked === undefined ? settingsLeftOut(instance) : [];
    return { id, name, driver: instance.driver, blocked, leftOut };
  });
