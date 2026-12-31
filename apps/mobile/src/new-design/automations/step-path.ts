import type { CanvasNode } from "@yunoo/client-runtime/automation-tree";
import type { AutomationBranch, AutomationStep } from "@yunoo/contracts";

/** A step on the path shown, and the answer it goes on with; null where nothing is asked. */
export interface PathStop {
  readonly node: CanvasNode;
  readonly answer: AutomationBranch | null;
}

export interface ShownPath {
  readonly stops: ReadonlyArray<PathStop>;
  /** A step shown higher up, or on another path, that this one goes on with. */
  readonly joins: AutomationStep | null;
}

/**
 * One way through an automation, top to bottom, one step a line: where a step asks something, the
 * way of the answer chosen for it, "yes" until another is.
 */
export function shownPath(
  root: CanvasNode,
  answers: ReadonlyMap<string, AutomationBranch>,
): ShownPath {
  const stops: Array<PathStop> = [];
  for (let node = root; ;) {
    const asks = node.paths.some(({ place }) => place.branch !== undefined);
    const answer = asks ? (answers.get(node.id) ?? "yes") : null;
    stops.push({ node, answer });
    const next = node.paths.find(({ place }) => (place.branch ?? null) === answer);
    if (next?.kind !== "step") {
      return { stops, joins: next?.kind === "joins" ? next.step : null };
    }
    node = next.node;
  }
}
