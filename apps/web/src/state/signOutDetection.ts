import { endedSessionCause } from "@yunoo/client-runtime/connection";
import { runAtomCommand } from "@yunoo/client-runtime/state/runtime";
import * as Option from "effect/Option";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import { isSignedOutNow } from "../environments/primary/auth";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";

const primaryConnectionAtom = Atom.make((get) => {
  const environmentId = get(primaryEnvironmentIdAtom);
  if (environmentId === null) return null;
  const state = Option.getOrNull(
    AsyncResult.value(get(environmentCatalog.stateAtom(environmentId))),
  );
  return state && { environmentId, phase: state.phase, lastFailure: state.lastFailure };
}).pipe(Atom.withLabel("web-primary-connection"));

/**
 * Notices, in a tab that stays open, that the app's own server ended this browser's session. The
 * refusal only prompts the question: the auth gate then asks the server afresh, as a page load
 * does, so a refusal older than a new pairing signs nobody out.
 */
export function startSignOutDetection(
  router: { readonly invalidate: () => Promise<void> },
  registry: AtomRegistry.AtomRegistry = appAtomRegistry,
): () => void {
  // The desktop app renews the session of its own server by itself.
  if (window.desktopBridge) return () => {};
  let asking = false;
  // One retry per refusal, so that a server that contradicts itself is not asked in a loop.
  let retried = false;
  return registry.subscribe(
    primaryConnectionAtom,
    (connection) => {
      if (connection === null) return;
      const { environmentId, phase, lastFailure } = connection;
      if (phase === "connected" || phase === "backoff") retried = false;
      if (phase !== "blocked" || endedSessionCause(lastFailure) === null || asking) return;
      asking = true;
      void isSignedOutNow()
        .then(
          (signedOut) => signedOut,
          // The server went away meanwhile: the connection finds out by itself.
          () => false,
        )
        .then((signedOut) => {
          asking = false;
          if (signedOut) return router.invalidate();
          if (retried) return;
          retried = true;
          void runAtomCommand(registry, environmentCatalog.retryNow, environmentId);
        });
    },
    { immediate: true },
  );
}
