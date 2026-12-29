import { WS_METHODS } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { composioKeyRevision } from "./composioKeyRevision.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

const CATALOG_KEPT_MS = 30 * 60_000;

/** The apps bots can use, for a server with the `apps` capability. */
export function createAppEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    /** Thousands of apps in one answer, searched here: kept rather than read at each visit. */
    catalog: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:apps:catalog",
      tag: WS_METHODS.appsCatalog,
      staleTimeMs: CATALOG_KEPT_MS,
      idleTtlMs: CATALOG_KEPT_MS,
      refreshTrigger: ({ environmentId }) => composioKeyRevision(environmentId),
    }),
    /** What is connected, read on every visit: a connection expires on its own. */
    accounts: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:apps:accounts",
      tag: WS_METHODS.appsAccounts,
      staleTimeMs: 0,
      refreshTrigger: ({ environmentId }) => composioKeyRevision(environmentId),
    }),
    /** What each level lets bots do on one app. */
    actions: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:apps:actions",
      tag: WS_METHODS.appsActions,
      staleTimeMs: CATALOG_KEPT_MS,
      refreshTrigger: ({ environmentId }) => composioKeyRevision(environmentId),
    }),
    /** Answers with the account's bots once the change holds: show nothing before. */
    setAccess: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:apps:set-access",
      tag: WS_METHODS.appsSetAccess,
    }),
    /** The accounts being connected, the same on every device; with the `appSignIn` capability. */
    signIns: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:apps:sign-ins",
      tag: WS_METHODS.appsSignIns,
    }),
    /** What stops bots from using their apps; with the `appTroubles` capability. */
    troubles: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:apps:troubles",
      tag: WS_METHODS.appsTroubles,
    }),
    dismissPause: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:apps:dismiss-pause",
      tag: WS_METHODS.appsDismissPause,
    }),
    signIn: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:apps:sign-in",
      tag: WS_METHODS.appsSignIn,
    }),
    cancelSignIn: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:apps:cancel-sign-in",
      tag: WS_METHODS.appsCancelSignIn,
    }),
    disconnect: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:apps:disconnect",
      tag: WS_METHODS.appsDisconnect,
    }),
    /** What the person's own app takes: read at each opening, as its codes may be given meanwhile. */
    ownApp: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:apps:own-app",
      tag: WS_METHODS.appsOwnApp,
      staleTimeMs: 0,
      refreshTrigger: ({ environmentId }) => composioKeyRevision(environmentId),
    }),
    /** Every call still kept, a page at a time; with the `appHistory` capability, as what follows. */
    history: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:apps:history",
      tag: WS_METHODS.appsHistory,
      staleTimeMs: 0,
    }),
    /** The page after another one, read once: the first page alone is read again. */
    olderHistory: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:apps:older-history",
      tag: WS_METHODS.appsHistory,
    }),
    clearHistory: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:apps:clear-history",
      tag: WS_METHODS.appsClearHistory,
    }),
    /** Whether every app is cut, the same on every device. */
    status: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:apps:status",
      tag: WS_METHODS.appsStatus,
    }),
    cut: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:apps:cut",
      tag: WS_METHODS.appsCut,
    }),
    restore: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:apps:restore",
      tag: WS_METHODS.appsRestore,
    }),
  };
}
