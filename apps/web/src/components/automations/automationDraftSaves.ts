import type { AutomationGraph } from "@yunoo/contracts";

import { sameGraph } from "./automationCanvas.logic";

export type SaveOutcome =
  | { readonly kind: "saved"; readonly revision: number }
  | { readonly kind: "conflict" }
  | { readonly kind: "failed" };

/** How long a save may go unanswered before it counts as failed. */
export const ANSWER_WITHIN_MS: number = 15_000;

/** What `answer` gives, or `late` once `ms` went by without it: a page never waits for good. */
export const answeredWithin = <A>(answer: Promise<A>, ms: number, late: A): Promise<A> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    answer,
    new Promise<A>((resolve) => {
      timer = setTimeout(() => resolve(late), ms);
    }),
  ]).finally(() => clearTimeout(timer));
};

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
  const sendInTime = (graph: AutomationGraph) =>
    answeredWithin<SaveOutcome>(
      send(graph, revision).catch((): SaveOutcome => ({ kind: "failed" })),
      answerWithinMs,
      { kind: "failed" },
    );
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

type KeepOutcome = "kept" | "conflict" | "failed";

/**
 * Makes a bot's draft its owner's, once: what comes while it is asked waits for the same answer,
 * and one that failed is asked again. `isKept` once it was asked for, by whatever way.
 */
export function draftKeeper(
  /** Given the version the owner chose theirs over; without it, the one this window opened. */
  keep: (over: string | undefined) => Promise<KeepOutcome>,
  start: { readonly isKept: boolean },
) {
  let chosenOver: string | undefined;
  let answer: Promise<KeepOutcome> | null = start.isKept ? Promise.resolve("kept") : null;
  return {
    keep: (): Promise<KeepOutcome> => {
      answer ??= keep(chosenOver)
        .catch((): KeepOutcome => "failed")
        .then((outcome) => {
          if (outcome !== "kept") answer = null;
          return outcome;
        });
      return answer;
    },
    /** The owner's takes the place of this version, now and each time it is asked again. */
    over: (version: string) => {
      chosenOver = version;
    },
    isKept: () => answer !== null,
    /** It became the owner's another way: applied as its bot made it. */
    settle: () => {
      answer = Promise.resolve("kept");
    },
  };
}
