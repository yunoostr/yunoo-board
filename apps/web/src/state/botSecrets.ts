import { createBotSecretsEnvironmentAtoms } from "@yunoo/client-runtime/state/bot-secrets";
import type { BotSecret, EnvironmentId } from "@yunoo/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery } from "./query";

export const botSecretsEnvironment = createBotSecretsEnvironmentAtoms(connectionAtomRuntime);

export type BotSecretsView =
  | { readonly kind: "loading" }
  /** The server could not read its list, or the list did not come. */
  | { readonly kind: "failed"; readonly retry: () => void }
  | { readonly kind: "ready"; readonly secrets: ReadonlyArray<BotSecret> };

/** The bots' keys on one environment. `enabled` is false for a server that keeps none. */
export function useBotSecrets(environmentId: EnvironmentId, enabled: boolean): BotSecretsView {
  const list = useEnvironmentQuery(
    enabled ? botSecretsEnvironment.list({ environmentId, input: {} }) : null,
  );
  if (list.error !== null) {
    return list.isPending ? { kind: "loading" } : { kind: "failed", retry: list.refresh };
  }
  if (list.data === null) return { kind: "loading" };
  return list.data._tag === "ready"
    ? { kind: "ready", secrets: list.data.secrets }
    : { kind: "failed", retry: list.refresh };
}
