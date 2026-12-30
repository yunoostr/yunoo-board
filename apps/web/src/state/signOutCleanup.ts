import { Persistence } from "@yunoo/client-runtime/platform";
import { createRuntimeCommand, runAtomCommand } from "@yunoo/client-runtime/state/runtime";
import { EnvironmentId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { forgetBrowserHistory } from "../browserHistoryStore";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  SIGNED_OUT_OF_UNKNOWN_SERVER,
  SIGNED_OUT_STORAGE_KEY,
  readSignedOutEnvironmentId,
  writeSignedOutEnvironmentId,
} from "../signedOut";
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
  "yunoo:design-view:",
  "yunoo:spaces:",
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

/**
 * The cache half of removing a machine; the other half drops drafts, which signing out keeps. The
 * connection runtime can take a while to start, so it asks again whether the browser is signed out.
 */
const clearEnvironmentCache = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:sign-out:clear-cache",
  execute: (input: { environmentId: EnvironmentId; stillSignedOut: () => boolean }) =>
    Effect.flatMap(Persistence.EnvironmentCacheStore, (cache) =>
      input.stillSignedOut() ? cache.clear(input.environmentId) : Effect.void,
    ),
});

const signedOutOfAtom = Atom.make((get) =>
  get(primarySignedOutAtom)
    ? (get(primaryEnvironmentIdAtom) ?? SIGNED_OUT_OF_UNKNOWN_SERVER)
    : null,
).pipe(Atom.withLabel("web-signed-out-of"));

/**
 * Clears what this browser keeps of the account once it is signed out of the app's own server.
 * Each open tab clears on its own, after its own last write; settings and unsent drafts stay.
 *
 * Only the tab that hears it from the server writes the marker, and pairing again removes it. So a
 * tab that is late, or halfway through its cleanup, reads the marker before it erases anything.
 */
export function startSignOutCleanup(
  registry: AtomRegistry.AtomRegistry = appAtomRegistry,
  reload: () => void = () => window.location.reload(),
): () => void {
  const clear = (environmentId: EnvironmentId, stillSignedOut: () => boolean) => {
    removeAccountKeys();
    void forgetBrowserHistory(stillSignedOut);
    void runAtomCommand(registry, clearEnvironmentCache, { environmentId, stillSignedOut });
  };
  const onStorage = (event: StorageEvent) => {
    // Another tab paired this browser again: this one leaves the pairing page too.
    if (
      event.key === SIGNED_OUT_STORAGE_KEY &&
      event.newValue === null &&
      registry.get(primarySignedOutAtom)
    ) {
      reload();
      return;
    }
    // The id comes from the other tab: this one may not have reached the server yet.
    const signedOutOf = event.key === SIGNED_OUT_STORAGE_KEY ? event.newValue : null;
    if (signedOutOf === null || signedOutOf === SIGNED_OUT_OF_UNKNOWN_SERVER) return;
    const stillSignedOut = () => readSignedOutEnvironmentId() === signedOutOf;
    if (stillSignedOut()) clear(EnvironmentId.make(signedOutOf), stillSignedOut);
  };
  // False too when the browser refuses localStorage: then no other tab can lift the marker either.
  let marked = false;
  const unsubscribe = registry.subscribe(
    signedOutOfAtom,
    (signedOutOf) => {
      // The id can come after another tab has paired again.
      if (signedOutOf === null || (marked && readSignedOutEnvironmentId() === null)) return;
      // Before the marker, which a full localStorage would refuse.
      removeAccountKeys();
      if (signedOutOf === SIGNED_OUT_OF_UNKNOWN_SERVER) {
        if (readSignedOutEnvironmentId() === null) writeSignedOutEnvironmentId(signedOutOf);
        marked = readSignedOutEnvironmentId() !== null;
        return;
      }
      writeSignedOutEnvironmentId(signedOutOf);
      marked = readSignedOutEnvironmentId() !== null;
      clear(signedOutOf, () => !marked || readSignedOutEnvironmentId() === signedOutOf);
    },
    { immediate: true },
  );
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener("storage", onStorage);
    unsubscribe();
  };
}
