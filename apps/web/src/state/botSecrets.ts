import { createBotSecretsEnvironmentAtoms } from "@yunoo/client-runtime/state/bot-secrets";
import { AuthSettingsWriteScope, type BotSecret, type EnvironmentId } from "@yunoo/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery } from "./query";
import { useEnvironmentScopeDenied, useEnvironmentSessionAnswered } from "./session";

export const botSecretsEnvironment = createBotSecretsEnvironmentAtoms(connectionAtomRuntime);

export type BotSecretsView =
  | { readonly kind: "loading" }
  /** This device may not read the list. */
  | { readonly kind: "denied" }
  /** The server could not read its list, or the list did not come. */
  | { readonly kind: "failed"; readonly retry: () => void }
  | { readonly kind: "ready"; readonly secrets: ReadonlyArray<BotSecret> };

/** The bots' keys on one environment. `enabled` is false for a server that keeps none. */
export function useBotSecrets(environmentId: EnvironmentId, enabled: boolean): BotSecretsView {
  const denied = useEnvironmentScopeDenied(environmentId, AuthSettingsWriteScope);
  const rightsKnown = useEnvironmentSessionAnswered(environmentId);
  const list = useEnvironmentQuery(
    enabled && !denied ? botSecretsEnvironment.list({ environmentId, input: {} }) : null,
  );
  if (enabled && denied) return { kind: "denied" };
  if (list.error !== null) {
    // Refused before the device's rights are known, it may be for want of them.
    return list.isPending || !rightsKnown
      ? { kind: "loading" }
      : { kind: "failed", retry: list.refresh };
  }
  if (list.data === null) return { kind: "loading" };
  return list.data._tag === "ready"
    ? { kind: "ready", secrets: list.data.secrets }
    : { kind: "failed", retry: list.refresh };
}
