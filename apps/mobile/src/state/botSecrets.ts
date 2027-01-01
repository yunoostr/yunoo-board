import { useAtomValue } from "@effect/atom-react";
import { isAuthorizationFailure } from "@yunoo/client-runtime/rpc";
import { createBotSecretsEnvironmentAtoms } from "@yunoo/client-runtime/state/bot-secrets";
import { isEnvironmentAway } from "@yunoo/client-runtime/state/inbox";
import { serverFeatureStatus } from "@yunoo/client-runtime/state/runtime";
import type { BotSecretList, EnvironmentId } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentIdsAtom, environmentPresentations } from "./presentation";

export const botSecretsEnvironment = createBotSecretsEnvironmentAtoms(connectionAtomRuntime);

type Presentation = NonNullable<
  Atom.Type<ReturnType<typeof environmentPresentations.presentationAtom>>
>;

/** What a machine says of its keys, or why it says nothing. */
type MachineKeys =
  | { readonly kind: "loading" }
  /** Not connected: a list from before may no longer be true. */
  | { readonly kind: "away" }
  | { readonly kind: "outdated" }
  /** This phone may not see the keys there. */
  | { readonly kind: "denied" }
  /** Its answer failed, or it could not read its own list: that is not an empty one. */
  | { readonly kind: "failed" }
  | {
      readonly kind: "listed";
      readonly secrets: Extract<BotSecretList, { readonly _tag: "ready" }>["secrets"];
    };

export type VaultMachine = {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** Whether this phone may add, change and delete keys there. */
  readonly canChange: boolean;
} & MachineKeys;

/** What is known of a machine's keys without asking for them; null when they can be asked for. */
export function keysWithoutList(
  presentation: Pick<Presentation, "connection" | "serverConfig"> & {
    readonly entry: Pick<Presentation["entry"], "serverUpdateRequired">;
  },
): "away" | "outdated" | "loading" | null {
  if (presentation.entry.serverUpdateRequired === true) return "outdated";
  if (isEnvironmentAway(presentation.connection.phase)) return "away";
  const config = presentation.serverConfig;
  if (config === null) return "loading";
  return config.environment.capabilities.botSecrets === true ? null : "outdated";
}

export function keysOfResult<E>(result: AsyncResult.AsyncResult<BotSecretList, E>): MachineKeys {
  const list = AsyncResult.getOrElse(result, () => null);
  if (list !== null) {
    return list._tag === "ready" ? { kind: "listed", secrets: list.secrets } : { kind: "failed" };
  }
  if (AsyncResult.isFailure(result) && isAuthorizationFailure(result.cause)) {
    return { kind: "denied" };
  }
  const status = serverFeatureStatus(result);
  return { kind: status === "unsupported" ? "outdated" : status === "failed" ? status : "loading" };
}

const vaultMachineAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): VaultMachine | null => {
    const presentation = get(environmentPresentations.presentationAtom(environmentId));
    if (presentation === null || !presentation.entry.enabled) return null;
    const about = {
      environmentId,
      label: presentation.entry.target.label,
      canChange: get(botSecretsEnvironment.update.permissionAtom(environmentId)),
    };
    const without = keysWithoutList(presentation);
    return without === null
      ? {
          ...about,
          ...keysOfResult(get(botSecretsEnvironment.list({ environmentId, input: {} }))),
        }
      : { ...about, kind: without };
  }).pipe(Atom.withLabel(`mobile-vault:${environmentId}`)),
);

const vaultMachinesAtom = Atom.make((get) =>
  get(environmentIdsAtom).flatMap((id) => get(vaultMachineAtom(id)) ?? []),
).pipe(Atom.withLabel("mobile-vault-machines"));

/** The keys of every machine that is turned on, machine by machine. */
export const useVaultMachines = (): ReadonlyArray<VaultMachine> => useAtomValue(vaultMachinesAtom);

/** The keys of one machine; null once it is turned off or removed. */
export const useVaultMachine = (environmentId: EnvironmentId): VaultMachine | null =>
  useAtomValue(vaultMachineAtom(environmentId));

const hasVaultAtom = Atom.make((get) =>
  [...get(environmentPresentations.presentationsAtom).values()].some(
    ({ entry, serverConfig }) =>
      entry.enabled && serverConfig?.environment.capabilities.botSecrets === true,
  ),
).pipe(Atom.withLabel("mobile-has-vault"));

/** Whether some machine keeps keys for bots: Settings has no page for them otherwise. */
export const useHasVault = (): boolean => useAtomValue(hasVaultAtom);
