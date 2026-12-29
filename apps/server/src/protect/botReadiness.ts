import {
  type Bot,
  defaultInstanceIdForDriver,
  type ModelSelection,
  ProviderDriverKind,
  type ProviderInstanceConfig,
  type ProviderInstanceConfigMap,
  ProviderInstanceId,
} from "@yunoo/contracts";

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
    ({ name, value }) => isSignInVariable(name) && value !== "",
  );
  return variable === undefined ? undefined : { reason: "signIn", variable: variable.name };
};

/** An instance as saved, or the one Yunoo has without any setting: named after its driver. */
export const savedInstance = (
  instances: ProviderInstanceConfigMap,
  id: ProviderInstanceId,
): Pick<ProviderInstanceConfig, "driver" | "environment"> =>
  instances[id] ?? { driver: ProviderDriverKind.make(id) };

export const blockedText = (blocked: BotBlocked) =>
  blocked.reason === "agent"
    ? `it runs on ${blocked.driver}, and with protection bots run on Claude Code and Codex only`
    : `its provider has a key or an address of yours (${blocked.variable}), which bots don't get: with protection they use their own sign-in`;

/**
 * The bots that won't start under protection, to say before it goes on. A bot without a model of
 * its own counts with the default one; a project's own default is only known as its task starts.
 */
export const blockedBots = (
  bots: ReadonlyArray<Pick<Bot, "id" | "name" | "model">>,
  settings: {
    readonly providerInstances: ProviderInstanceConfigMap;
    readonly defaultModelSelection: ModelSelection | null;
  },
) =>
  bots.flatMap(({ id, name, model }) => {
    const instanceId =
      (model ?? settings.defaultModelSelection)?.instanceId ??
      defaultInstanceIdForDriver(ProviderDriverKind.make("claudeAgent"));
    const blocked = blockedInstance(savedInstance(settings.providerInstances, instanceId));
    return blocked === undefined ? [] : [{ id, name, blocked }];
  });
