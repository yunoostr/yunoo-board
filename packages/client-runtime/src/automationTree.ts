import {
  AUTOMATION_BRANCHING_STEPS,
  AUTOMATION_TRIGGER_ID,
  type AutomationBranch,
  type AutomationGraph,
  type AutomationStep,
} from "@yunoo/contracts";

/** Where a path goes on: after a step, and on a branching step's `yes` or `no`. */
export interface Place {
  readonly from: string;
  readonly branch?: AutomationBranch | undefined;
}

/** What one path out of a step leads to: a step drawn under it, one drawn elsewhere, or nothing. */
export type CanvasPath =
  | { readonly kind: "step"; readonly place: Place; readonly node: CanvasNode }
  | { readonly kind: "joins"; readonly place: Place; readonly step: AutomationStep }
  | { readonly kind: "end"; readonly place: Place };

/** A step as the canvas draws it, top-down, with the paths out of it. */
export interface CanvasNode {
  readonly id: string;
  /** Null for the trigger. */
  readonly step: AutomationStep | null;
  readonly paths: ReadonlyArray<CanvasPath>;
}

/** Whether the steps after it depend on an answer. */
export const isBranching = (step: AutomationStep | null) =>
  step !== null && AUTOMATION_BRANCHING_STEPS.has(step.type);

export const samePlace = (link: AutomationGraph["links"][number], place: Place) =>
  link.from === place.from && (link.branch ?? undefined) === place.branch;

/**
 * The graph from its trigger down, each step under the first one that leads to it. A step two paths
 * lead to is drawn once, the other path saying it joins it; steps nothing leads to come after.
 */
export function canvasTree(graph: AutomationGraph): {
  readonly root: CanvasNode;
  readonly loose: ReadonlyArray<CanvasNode>;
} {
  const steps = new Map(graph.steps.map((step) => [step.id, step]));
  const drawn = new Set<string>();
  const build = (id: string): CanvasNode => {
    drawn.add(id);
    const step = steps.get(id) ?? null;
    const places: ReadonlyArray<Place> = isBranching(step)
      ? [
          { from: id, branch: "yes" },
          { from: id, branch: "no" },
        ]
      : [{ from: id }];
    const paths = places.map((place): CanvasPath => {
      const to = graph.links.find((link) => samePlace(link, place))?.to;
      const target = to === undefined ? undefined : steps.get(to);
      if (target === undefined) return { kind: "end", place };
      if (drawn.has(target.id)) return { kind: "joins", place, step: target };
      return { kind: "step", place, node: build(target.id) };
    });
    return { id, step, paths };
  };
  const root = build(AUTOMATION_TRIGGER_ID);
  // Each chain once, from a step nothing leads to; a loop nothing leads to, from any of its steps.
  const incoming = new Set(graph.links.map((link) => link.to));
  const loose: Array<CanvasNode> = [];
  for (const step of [...graph.steps.filter((each) => !incoming.has(each.id)), ...graph.steps]) {
    if (!drawn.has(step.id)) loose.push(build(step.id));
  }
  return { root, loose };
}
