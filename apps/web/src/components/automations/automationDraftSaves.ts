import type { AutomationGraph } from "@yunoo/contracts";

export type SaveOutcome =
  | { readonly kind: "saved"; readonly revision: number }
  | { readonly kind: "conflict" }
  | { readonly kind: "failed" };

/** How long a save may go unanswered before it counts as failed. */
const ANSWER_WITHIN_MS = 15_000;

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
  options: { readonly answerWithinMs?: number } = {},
) {
  const answerWithinMs = options.answerWithinMs ?? ANSWER_WITHIN_MS;
  /** What the server has from this window; null once another window's version replaced it. */
  let saved: AutomationGraph | null = start.graph;
  let revision = start.revision;
  let conflicted = false;
  return {
    /** Resolves once this graph is saved, or once it is known it could not be. */
    save: (graph: AutomationGraph): Promise<"saved" | "conflict" | "failed"> => {
      const done = afterSaves(key).then(async () => {
        if (conflicted) return "conflict" as const;
        if (graph === saved) return "saved" as const;
        // A send with no answer is a failed one: the page never waits on it for good.
        let timer: ReturnType<typeof setTimeout> | undefined;
        const outcome = await Promise.race([
          send(graph, revision).catch((): SaveOutcome => ({ kind: "failed" })),
          new Promise<SaveOutcome>((resolve) => {
            timer = setTimeout(() => resolve({ kind: "failed" }), answerWithinMs);
          }),
        ]);
        clearTimeout(timer);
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
    /** Another window changed it, as a refused Apply finds: nothing is sent until one is chosen. */
    block: () => {
      conflicted = true;
    },
    /**
     * The next save replaces what the other window saved, on the revision it is at now, even a
     * graph this window had saved before.
     */
    keepMine: (current: number) => {
      revision = current;
      saved = null;
      conflicted = false;
    },
    revision: () => revision,
  };
}
