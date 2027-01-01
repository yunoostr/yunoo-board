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

/** What a text pasted or dropped in the field of a name is. The field shows what it holds. */
export type PastedName =
  | { readonly kind: "name" }
  | { readonly kind: "variable"; readonly name: string; readonly value: string }
  /** It may hold a value that cannot be told apart: it must not be shown. */
  | { readonly kind: "refused" };

const REFUSED: PastedName = { kind: "refused" };

/** Reads one `NAME=value`, as in a `.env` file. */
export function readPastedName(pasted: string): PastedName {
  const text = pasted.replace(/\r\n?/g, "\n").trim();
  // No name has one of these, and a text that holds more than a name has one.
  if (!/[=:\n]/.test(text)) return { kind: "name" };
  const head = /^(?:export[ \t]+)?([A-Za-z_][\w-]*)[ \t]*=(?!=)/.exec(text);
  if (head?.[1] === undefined) return REFUSED;
  const value = writtenValue(text.slice(head[0].length));
  return value === null || value === ""
    ? REFUSED
    : { kind: "variable", name: variableNameOf(head[1]), value };
}

/** The value after the `=`, without its quotes or its comment. Null when its end is not clear. */
function writtenValue(written: string): string | null {
  const start = written.trimStart();
  if (start.startsWith('"') || start.startsWith("'")) {
    const quoted = /^(?:"((?:[^"\\]|\\[^])*)"|'([^']*)')[ \t]*(?:#.*)?$/.exec(start);
    return quoted === null ? null : (quoted[1] ?? quoted[2] ?? null);
  }
  if (written.includes("\n")) return null;
  const value = written.replace(/[ \t]#.*$/, "").trim();
  return /[ \t][A-Za-z_][\w-]*=/.test(value) ? null : value;
}
