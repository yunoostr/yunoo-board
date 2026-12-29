import { Persistence } from "@yunoo/client-runtime/platform";
import { createRuntimeCommand, runAtomCommand } from "@yunoo/client-runtime/state/runtime";
import { EnvironmentId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { forgetBrowserHistory } from "../browserHistoryStore";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { SIGNED_OUT_STORAGE_KEY, writeSignedOutEnvironmentId } from "../signedOut";
import { primaryEnvironmentIdAtom, primarySignedOutAtom } from "./primaryEnvironment";

/**
 * What localStorage holds of the account besides settings and unsent drafts. Prefixes, so that the
 * versions of a key all go. Each of these is written through a check of `signedOut.ts`.
 */
const ACCOUNT_KEY_PREFIXES = [
  "yunoo.pullRequests.list",
  "yunoo.pullRequests.detail:",
  "yunoo.pullRequests.recentDetails",
  "yunoo.fileTreeExpandedDirectories",
  "yunoo:thread-search-history:",
  "yunoo:closed-views:",
  "yunoo:right-panel-state:",
  "yunoo:diff-panel-state:",
  "yunoo:browser-favicons:",
];

function removeAccountKeys(): void {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
    for (const key of keys) {
      if (key !== null && ACCOUNT_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        localStorage.removeItem(key);
      }
    }
  } catch {}
}

/** The cache half of removing a machine; the other half drops drafts, which signing out keeps. */
const clearEnvironmentCache = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:sign-out:clear-cache",
  execute: (environmentId: EnvironmentId) =>
    Effect.flatMap(Persistence.EnvironmentCacheStore, (cache) => cache.clear(environmentId)),
});

const signedOutEnvironmentIdAtom = Atom.make((get) =>
  get(primarySignedOutAtom) ? get(primaryEnvironmentIdAtom) : null,
).pipe(Atom.withLabel("web-signed-out-environment-id"));

/**
 * Clears what this browser keeps of the account once it is signed out of the app's own server.
 * Each open tab clears on its own, after its own last write; settings and unsent drafts stay.
 */
export function startSignOutCleanup(
  registry: AtomRegistry.AtomRegistry = appAtomRegistry,
): () => void {
  const clear = (environmentId: EnvironmentId) => {
    // Before the marker, which a full localStorage would refuse.
    removeAccountKeys();
    writeSignedOutEnvironmentId(environmentId);
    void forgetBrowserHistory();
    void runAtomCommand(registry, clearEnvironmentCache, environmentId);
  };
  const onStorage = (event: StorageEvent) => {
    // The id comes from the other tab: this one may not have reached the server yet.
    if (event.key === SIGNED_OUT_STORAGE_KEY && event.newValue) {
      clear(EnvironmentId.make(event.newValue));
    }
  };
  window.addEventListener("storage", onStorage);
  const unsubscribe = registry.subscribe(
    signedOutEnvironmentIdAtom,
    (environmentId) => {
      if (environmentId !== null) clear(environmentId);
    },
    { immediate: true },
  );
  return () => {
    window.removeEventListener("storage", onStorage);
    unsubscribe();
  };
}
