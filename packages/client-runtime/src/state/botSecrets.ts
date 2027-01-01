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
