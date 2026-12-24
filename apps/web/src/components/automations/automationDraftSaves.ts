import type { AutomationGraph } from "@yunoo/contracts";

import { sameGraph } from "./automationCanvas.logic";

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
    /** The draft the server has now, to tell a late answer from another window's change. */
    readonly reread?: () => Promise<{
      readonly graph: AutomationGraph;
      readonly revision: number;
    } | null>;
  },
  options: { readonly answerWithinMs?: number } = {},
) {
  const answerWithinMs = options.answerWithinMs ?? ANSWER_WITHIN_MS;
  /** What the server has from this window; null once another window's version replaced it. */
  let saved: AutomationGraph | null = start.graph;
  let revision = start.revision;
  let conflicted = false;
  /** What was sent without an answer in time: the server may have taken it after all. */
  let unanswered: AutomationGraph | null = null;
  /** A send that waits no longer than `answerWithinMs`, and counts as failed past it. */
  const sendInTime = async (graph: AutomationGraph) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const outcome = await Promise.race([
      send(graph, revision).catch((): SaveOutcome => ({ kind: "failed" })),
      new Promise<SaveOutcome>((resolve) => {
        timer = setTimeout(() => resolve({ kind: "failed" }), answerWithinMs);
      }),
    ]);
    clearTimeout(timer);
    return outcome;
  };
  return {
    /** Resolves once this graph is saved, or once it is known it could not be. */
    save: (graph: AutomationGraph): Promise<"saved" | "conflict" | "failed"> => {
      const done = afterSaves(key).then(async () => {
        if (conflicted) return "conflict" as const;
        if (graph === saved) return "saved" as const;
        let outcome = await sendInTime(graph);
        // A conflict on a draft that is what this window sent late is its own save, answered
        // after the delay: it goes on from there without a word.
        const late = unanswered;
        if (outcome.kind === "conflict" && late !== null && on.reread !== undefined) {
          const server = await on.reread().catch(() => null);
          if (server !== null && sameGraph(server.graph, late)) {
            saved = late;
            revision = server.revision;
            outcome = sameGraph(late, graph)
              ? { kind: "saved", revision }
              : await sendInTime(graph);
          }
        }
        unanswered = outcome.kind === "failed" ? graph : null;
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
    /**
     * Another change of the draft, as its name: sent in the same line as the saves, on the
     * revision the last one gave, so neither goes on an old one.
     */
    send: (other: (revision: number) => Promise<SaveOutcome>): Promise<SaveOutcome["kind"]> => {
      const done = afterSaves(key).then(async () => {
        if (conflicted) return "conflict" as const;
        const outcome = await other(revision).catch((): SaveOutcome => ({ kind: "failed" }));
        if (outcome.kind === "saved") revision = outcome.revision;
        else if (outcome.kind === "conflict") {
          conflicted = true;
          on.conflict();
        }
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
