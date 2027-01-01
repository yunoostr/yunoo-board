import {
  type BotId,
  type BotSecret,
  type BotSecretAccess,
  type BotSecretHolder,
  WS_METHODS,
} from "@yunoo/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** The keys the owner keeps for bots, on a server with the `botSecrets` capability. */
export function createBotSecretsEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    list: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:bot-secrets:list",
      tag: WS_METHODS.botSecretsSubscribe,
    }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot-secrets:create",
      tag: WS_METHODS.botSecretsCreate,
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot-secrets:update",
      tag: WS_METHODS.botSecretsUpdate,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot-secrets:delete",
      tag: WS_METHODS.botSecretsDelete,
    }),
  };
}

/** The bots a key names; none for a key that goes to all of them. */
export const botSecretHolders = (access: BotSecretAccess): ReadonlyArray<BotSecretHolder> =>
  access.type === "some" ? access.bots : [];

/**
 * The keys one bot gets: its own first, then those it shares, then those for all. As on the server,
 * a key that names the bot takes the place of the one of the same name for all.
 */
export function secretsOfBot(
  secrets: ReadonlyArray<BotSecret>,
  botId: BotId,
): ReadonlyArray<BotSecret> {
  const named = secrets.filter(({ access }) =>
    botSecretHolders(access).some((holder) => holder.id === botId),
  );
  const names = new Set(named.map((secret) => secret.name.toUpperCase()));
  const isOwn = (secret: BotSecret) => botSecretHolders(secret.access).length === 1;
  return [
    ...named.filter(isOwn),
    ...named.filter((secret) => !isOwn(secret)),
    ...secrets.filter(
      (secret) => secret.access.type === "all" && !names.has(secret.name.toUpperCase()),
    ),
  ];
}

/** What is typed as a key's name, as a variable is usually written. */
export const variableNameOf = (typed: string) => typed.replace(/[\s-]/g, "_").toUpperCase();

/**
 * A pasted `NAME=value`, as a line of a `.env` file. Null for anything else: several variables, or
 * a value that only ends with `=`.
 */
export function pastedVariable(
  text: string,
): { readonly name: string; readonly value: string } | null {
  const match = /^(?:export\s+)?([A-Za-z_]\w*)\s*=(?!=)\s*(\S.*)$/.exec(text.trim());
  const [, name, written] = match ?? [];
  if (name === undefined || written === undefined) return null;
  const quoted = /^(["'])(.*)\1$/.exec(written);
  const value = quoted?.[2] ?? written;
  return value === "" ? null : { name: variableNameOf(name), value };
}
