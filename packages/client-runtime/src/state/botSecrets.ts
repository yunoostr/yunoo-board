import { WS_METHODS } from "@yunoo/contracts";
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
      // A refusal ends it: a new connection may be allowed.
      retryFailureOnNewSession: true,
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
