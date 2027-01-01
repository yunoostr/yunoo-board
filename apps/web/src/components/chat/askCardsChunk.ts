import type { AtomRegistry } from "effect/reactivity";

import { defineChunk } from "../../lib/chunk";
import { environmentThreadShells } from "../../state/threads";

/** The cards above the message box that wait for an answer: approvals, plans and questions. */
export const askCardsChunk = defineChunk(() => import("./askCardModules"));

/**
 * Fetches the cards as soon as any thread in the list waits for an answer, which is known before
 * the thread itself has loaded: its card is then there from the first render.
 */
export function startAskCardsPreload(registry: AtomRegistry.AtomRegistry): void {
  const stop = registry.subscribe(
    environmentThreadShells.quietThreadShellsAtom,
    (shells) => {
      const waiting = shells.some(
        (shell) =>
          shell.hasPendingApprovals ||
          shell.hasPendingUserInput ||
          shell.hasActionableProposedPlan ||
          shell.pendingSubagentRequest != null,
      );
      if (!waiting) return;
      askCardsChunk.preload();
      // The first value arrives while subscribing.
      queueMicrotask(() => stop());
    },
    { immediate: true },
  );
}
