import type { AutomationGraph } from "@yunoo/contracts";

export type SaveOutcome =
  | { readonly kind: "saved"; readonly revision: number }
  | { readonly kind: "conflict" }
  | { readonly kind: "failed" };

/** The saves of each draft, by machine and automation: they outlast the editor that made them. */
const queues = new Map<string, Promise<void>>();

/** Once what was sent for this draft has its answer: an editor opened again reads only then. */
export const afterSaves = (key: string): Promise<void> => queues.get(key) ?? Promise.resolve();

/**
 * Sends a draft one save at a time: the next waits for the answer and goes on the revision it gave.
 * A conflict sends nothing more until the owner keeps their version or takes the other.
 */
export function draftSaver(
  key: string,
  start: { readonly graph: AutomationGraph; readonly revision: number },
  send: (graph: AutomationGraph, revision: number) => Promise<SaveOutcome>,
  on: {
    readonly saved: (graph: AutomationGraph, revision: number) => void;
    readonly conflict: () => void;
    readonly failed: () => void;
  },
) {
  let saved = start.graph;
  let revision = start.revision;
  let conflicted = false;
  return {
    /** Resolves once this graph is saved, or once it is known it could not be. */
    save: (graph: AutomationGraph): Promise<"saved" | "conflict" | "failed"> => {
      const done = afterSaves(key).then(async () => {
        if (conflicted) return "conflict" as const;
        if (graph === saved) return "saved" as const;
        const outcome = await send(graph, revision).catch((): SaveOutcome => ({ kind: "failed" }));
        if (outcome.kind === "saved") {
          saved = graph;
          revision = outcome.revision;
          on.saved(graph, revision);
        } else if (outcome.kind === "conflict") {
          conflicted = true;
          on.conflict();
        } else on.failed();
        return outcome.kind;
      });
      queues.set(
        key,
        done.then(() => undefined),
      );
      return done;
    },
    /** The next save replaces what the other window saved, on the revision it is at now. */
    keepMine: (current: number) => {
      revision = current;
      conflicted = false;
    },
    revision: () => revision,
  };
}
