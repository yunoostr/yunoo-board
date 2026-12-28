import {
  AUTOMATION_BRANCHING_STEPS,
  AUTOMATION_TRIGGER_ID,
  type AutomationBranch,
  type AutomationGraph,
  type AutomationStep,
  automationGraphText,
  automationStepValues,
  type AutomationTryResult,
  type AutomationTryStep,
  type AutomationValue,
  isAutomationReferencePart,
} from "@yunoo/contracts";

import { randomUUID } from "~/lib/utils";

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

const isBranching = (step: AutomationStep | null) =>
  step !== null && AUTOMATION_BRANCHING_STEPS.has(step.type);

const samePlace = (link: AutomationGraph["links"][number], place: Place) =>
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

/** What starts it, then its steps, in the order the canvas draws them. */
export function drawnOrder(graph: AutomationGraph): ReadonlyArray<string> {
  const { root, loose } = canvasTree(graph);
  const below = (node: CanvasNode): ReadonlyArray<string> => [
    node.id,
    ...node.paths.flatMap((path) => (path.kind === "step" ? below(path.node) : [])),
  ];
  return [root, ...loose].flatMap(below);
}

/** Never one a step had before: a later step, or a run, can still name a step taken out. */
export const freshStepId = (type: string) =>
  `${type}-${randomUUID().replaceAll("-", "").slice(0, 12)}`;

/**
 * Puts a step at a place: at the end of a path, or between a step and the one it led to, which
 * then follows the new one (on its `yes` path when it branches).
 */
export function insertStep(graph: AutomationGraph, place: Place, step: AutomationStep) {
  const next = graph.links.find((link) => samePlace(link, place));
  const links = graph.links.filter((link) => link !== next);
  links.push({
    from: place.from,
    to: step.id,
    ...(place.branch === undefined ? {} : { branch: place.branch }),
  });
  if (next !== undefined) {
    links.push({
      from: step.id,
      to: next.to,
      ...(isBranching(step) ? { branch: "yes" as const } : {}),
    });
  }
  return { ...graph, steps: [...graph.steps, step], links };
}

/** The steps `start` leads to, through any path, with `start` itself. */
function reached(links: AutomationGraph["links"], start: string): ReadonlySet<string> {
  const seen = new Set([start]);
  for (let grew = true; grew;) {
    grew = false;
    for (const link of links) {
      if (seen.has(link.from) && !seen.has(link.to)) {
        seen.add(link.to);
        grew = true;
      }
    }
  }
  return seen;
}

/**
 * Takes a step out. What led to it leads on to what followed it; of a step that branches, that is
 * its `yes` path, or the path to what the task sends when only the other one leads there. The steps
 * only the path left out led to go with it.
 */
export function removeStep(graph: AutomationGraph, id: string): AutomationGraph {
  const removed = graph.steps.find((step) => step.id === id);
  if (removed === undefined) return graph;
  const rest = graph.links.filter((link) => link.from !== id);
  const out = graph.links.filter((link) => link.from === id);
  const prompt = graph.steps.find((step) => step.type === "prompt")?.id;
  const usual = isBranching(removed) ? out.find((link) => link.branch === "yes") : out[0];
  const toPrompt =
    prompt === undefined ? [] : out.filter((link) => reached(rest, link.to).has(prompt));
  const kept = (usual === undefined || !toPrompt.includes(usual) ? (toPrompt[0] ?? usual) : usual)
    ?.to;
  const links = rest.flatMap((link) =>
    link.to !== id ? [link] : kept === undefined ? [] : [{ ...link, to: kept }],
  );
  const before = reached(graph.links, AUTOMATION_TRIGGER_ID);
  const after = reached(links, AUTOMATION_TRIGGER_ID);
  const gone = (stepId: string) => stepId === id || (before.has(stepId) && !after.has(stepId));
  return {
    ...graph,
    steps: graph.steps.filter((step) => !gone(step.id)),
    links: links.filter((link) => !gone(link.from) && !gone(link.to)),
  };
}

/** The other steps that taking this one out takes out with it. */
export function takenWith(graph: AutomationGraph, id: string): ReadonlyArray<AutomationStep> {
  const left = new Set(removeStep(graph, id).steps.map((step) => step.id));
  return graph.steps.filter((step) => step.id !== id && !left.has(step.id));
}

/** Replaces one step with a changed copy, keeping its place. */
export const updateStep = (graph: AutomationGraph, step: AutomationStep): AutomationGraph => ({
  ...graph,
  steps: graph.steps.map((each) => (each.id === step.id ? step : each)),
});

/** Whether two graphs say the same, whatever order their fields were written in. */
export const sameGraph = (left: AutomationGraph | null, right: AutomationGraph | null) =>
  automationGraphText(left) === automationGraphText(right);
/**
 * The trigger and the steps that run before `id` on every path to it, in the order they run: the
 * only ones whose infos it can use. None for a step nothing leads to.
 */
export function runsBefore(graph: AutomationGraph, id: string): ReadonlyArray<string> {
  const known = new Map<string, ReadonlySet<string> | null>();
  const before = (at: string, open: ReadonlySet<string>): ReadonlySet<string> | null => {
    if (at === AUTOMATION_TRIGGER_ID) return new Set();
    const done = known.get(at);
    if (done !== undefined) return done;
    if (open.has(at)) return null;
    const inner = new Set([...open, at]);
    const each = graph.links
      .filter((link) => link.to === at)
      .flatMap((link) => {
        const found = before(link.from, inner);
        return found === null ? [] : [new Set([...found, link.from])];
      });
    const [first, ...rest] = each;
    const result =
      first === undefined
        ? null
        : new Set([...first].filter((step) => rest.every((other) => other.has(step))));
    known.set(at, result);
    return result;
  };
  const found = before(id, new Set());
  if (found === null) return [];
  // Breadth first from the trigger: the order the steps run in on every path.
  const order = [AUTOMATION_TRIGGER_ID];
  for (const at of order) {
    for (const link of graph.links) {
      if (link.from === at && !order.includes(link.to)) order.push(link.to);
    }
  }
  return order.filter((step) => found.has(step));
}

/** The step with each of its values changed by `change`. */
export function mapValues(
  step: AutomationStep,
  change: (value: AutomationValue) => AutomationValue,
): AutomationStep {
  switch (step.type) {
    case "condition":
      return {
        ...step,
        rules: step.rules.map((rule) => ({
          ...rule,
          left: change(rule.left),
          right: change(rule.right),
        })),
      };
    case "notify":
      return { ...step, message: change(step.message) };
    case "approval":
      return { ...step, question: change(step.question) };
    case "bot":
      return step.brief === undefined ? step : { ...step, brief: change(step.brief) };
    case "workflow":
      return step.payload === undefined ? step : { ...step, payload: change(step.payload) };
    case "issue": {
      const { issue, body, issueTitle, assignee } = step;
      return {
        ...step,
        ...(issue === undefined ? {} : { issue: change(issue) }),
        ...(body === undefined ? {} : { body: change(body) }),
        ...(issueTitle === undefined ? {} : { issueTitle: change(issueTitle) }),
        ...(assignee === undefined ? {} : { assignee: change(assignee) }),
      };
    }
    case "pullRequest": {
      const { pullRequest, body } = step;
      return {
        ...step,
        ...(pullRequest === undefined ? {} : { pullRequest: change(pullRequest) }),
        ...(body === undefined ? {} : { body: change(body) }),
      };
    }
    default:
      return step;
  }
}

/** Why the run can leave what the try showed: what `step` answers, does or reads that time. */
export interface Doubt {
  readonly step: string;
  /** `untold`: the try, made by another version, did not say it. */
  readonly by: "answers" | "does" | "reads" | "untold";
}

/** A step the run takes for sure; its text is another one when `textBy` gives another then. */
export interface SureStep {
  readonly tried: AutomationTryStep;
  readonly step: AutomationStep;
  readonly textBy?: string;
}

/** Steps one after the other, up to where they stop being sure. */
export interface ForRealPath {
  /** The approval whose refusal leads here; null for the way everything is approved. */
  readonly refused: string | null;
  /** The approvals refused before that one, in order. */
  readonly after: ReadonlyArray<string>;
  readonly sure: ReadonlyArray<SureStep>;
  readonly doubt: Doubt | null;
  /** Every step that may write past the doubt, whichever way the run goes. */
  readonly maybe: ReadonlyArray<AutomationStep>;
}

/** What a step gives a run: an answer, the effect of what it does, or what it reads then. */
const doubtOn = (graph: AutomationGraph, id: string): Doubt => {
  const step = graph.steps.find((each) => each.id === id);
  if (step?.type === "bot" || step?.type === "approval") return { step: id, by: "answers" };
  const reads =
    step === undefined ||
    step.type === "notify" ||
    ((step.type === "issue" || step.type === "pullRequest") && step.action === "read");
  return { step: id, by: reads ? "reads" : "does" };
};

/** The steps a run can reach from `from`, itself first. */
function reachedFrom(graph: AutomationGraph, from: string) {
  const reached = new Set([from]);
  for (const at of reached) {
    for (const link of graph.links) if (link.from === at) reached.add(link.to);
  }
  return reached;
}

/** Those of them that write or let something write. */
function writesFrom(graph: AutomationGraph, from: string) {
  return [...reachedFrom(graph, from)].flatMap((id) => {
    const step = graph.steps.find((each) => each.id === id);
    return step === undefined ||
      step.type === "condition" ||
      step.type === "wait" ||
      ((step.type === "issue" || step.type === "pullRequest") && step.action === "read")
      ? []
      : [step];
  });
}

const isApproval = (id: string) => (step: AutomationStep) =>
  step.id === id && step.type === "approval";

/**
 * The steps of `path` a run takes for sure, `before` being the ones that led to it, and what
 * decides once they stop being so. A try starts no bot and no workflow and writes nothing: what
 * hangs on what one gives is a guess, as is what reads after it. What a step reads on the way is
 * read again then: it can change a text, and which path is taken.
 */
function sureSteps(
  graph: AutomationGraph,
  before: ReadonlyArray<AutomationTryStep>,
  path: ReadonlyArray<AutomationTryStep>,
) {
  const unknown = new Map<string, Doubt["by"]>();
  const trigger = graph.trigger?.type;
  // Started by hand or by the clock, who and when are not those of the try.
  const readThen = new Set<string>(
    trigger === "manual" ||
      trigger === "time" ||
      trigger === "interval" ||
      trigger === "scheduledTask"
      ? [AUTOMATION_TRIGGER_ID]
      : [],
  );
  const sure: Array<SureStep> = [];
  const steps = [...before, ...path];
  let acted: string | null = null;
  for (const [at, tried] of steps.entries()) {
    const step = graph.steps.find((each) => each.id === tried.step);
    if (step === undefined) continue;
    const isLed = at < before.length;
    const refs = automationStepValues(step)
      .flatMap((value) => value ?? [])
      .filter(isAutomationReferencePart);
    const hung = refs.find(
      ({ ref }) =>
        unknown.has(ref.step) &&
        // Which path it takes is what the approval gives: only the rest is not known.
        !(ref.path[0] === "approved" && graph.steps.some(isApproval(ref.step))),
    );
    if (!isLed && hung !== undefined) {
      return {
        sure,
        doubt: { step: hung.ref.step, by: unknown.get(hung.ref.step) ?? "does" },
        from: step.id,
      };
    }
    if (!isLed && tried.needs !== undefined) {
      const doubt =
        tried.needs === step.id
          ? { step: step.id, by: "untold" as const }
          : doubtOn(graph, tried.needs);
      return { sure, doubt, from: step.id };
    }
    if (!isLed && tried.outcome === "read" && at < steps.length - 1 && acted !== null) {
      return { sure, doubt: { step: acted, by: "does" as const }, from: step.id };
    }
    const target =
      step.type === "issue" ? step.issue : step.type === "pullRequest" ? step.pullRequest : [];
    const read = refs.find(({ ref }) => readThen.has(ref.step))?.ref.step;
    const chosenBy =
      step.type === "condition"
        ? read
        : (target ?? []).filter(isAutomationReferencePart).find(({ ref }) => readThen.has(ref.step))
            ?.ref.step;
    if (!isLed && chosenBy !== undefined) {
      return { sure, doubt: { step: chosenBy, by: "reads" as const }, from: step.id };
    }
    if (!isLed) {
      sure.push({ tried, step, ...(read === undefined ? {} : { textBy: read }) });
    }
    if (tried.outcome === "read") readThen.add(step.id);
    if (step.type === "bot" || step.type === "prompt" || step.type === "workflow") acted = step.id;
    if (step.type === "bot" || step.type === "approval") unknown.set(step.id, "answers");
    else if (step.type === "workflow" || (tried.outcome === "held" && step.type !== "notify")) {
      unknown.set(step.id, "does");
    }
    if (read !== undefined && step.type === "notify") readThen.add(step.id);
  }
  return { sure, doubt: null, from: null };
}

/** Past this many ways through its approvals, a graph is told by what each may lead to. */
const WAYS_TOLD = 64;

/**
 * What a try showed of a refusal of `approval` met after a no to `way`. One that leads to the same
 * as on another way is shown once, on that one. None when nothing says which of several it is.
 */
const refusalsOn = (trial: AutomationTryResult, approval: string, way: ReadonlyArray<string>) => {
  const shown = (trial.refusals ?? []).filter((refusal) => refusal.step === approval);
  const here = shown.filter(
    ({ after }) => after === undefined || after.join(" ") === way.join(" "),
  );
  if (here.length > 0) return here;
  return new Set(shown.map(({ steps }) => JSON.stringify(steps))).size === 1
    ? shown.slice(0, 1)
    : [];
};

/** The steps between `from` and `to`, as a run that may take any of them leaves what comes after. */
const mayLead = (graph: AutomationGraph, from: string, to: string) => {
  const reached = reachedFrom(graph, from);
  return graph.steps.flatMap((step): ReadonlyArray<AutomationTryStep> =>
    reached.has(step.id) && step.id !== to && reachedFrom(graph, step.id).has(to)
      ? [{ step: step.id, outcome: "action" in step && step.action === "read" ? "read" : "held" }]
      : [],
  );
};

/** An approval a run comes to, by the approvals refused before it and the steps that led there. */
interface Met {
  readonly id: string;
  readonly after: ReadonlyArray<string>;
  /** `after` as the try has it: another way when it showed a refusal there. */
  readonly way: ReadonlyArray<string>;
  readonly led: ReadonlyArray<AutomationTryStep>;
}

/** What a run for real does, by what the try showed: approved all along, then each refusal. */
export function forRealPaths(
  graph: AutomationGraph,
  trial: AutomationTryResult,
): ReadonlyArray<ForRealPath> {
  const paths: Array<ForRealPath> = [];
  /** The approvals past the ways told. */
  const beyond = new Set<string>();
  const refusedTo = (id: string) =>
    graph.links.find((link) => link.from === id && link.branch === "no")?.to;
  const untold = (id: string, to: string, after: ReadonlyArray<string>): ForRealPath => ({
    refused: id,
    after,
    sure: [],
    doubt: { step: id, by: "untold" },
    maybe: writesFrom(graph, to),
  });
  /** Those a run may come to, by what only it knows. */
  let maybeMet: ReadonlyArray<Met> = [];
  const refuse = ({ id, after, way, led }: Met) => {
    const refusals = refusalsOn(trial, id, way);
    const to = refusedTo(id);
    if (refusals.length === 0) {
      if (to !== undefined) paths.push(untold(id, to, after));
    } else if (paths.length >= WAYS_TOLD) {
      for (const each of reachedFrom(graph, id)) beyond.add(each);
    } else {
      for (const refusal of refusals) {
        follow(id, [...after, id], [...(refusal.after ?? way), id], led, refusal.steps);
      }
    }
  };
  const follow = (
    refused: string | null,
    after: ReadonlyArray<string>,
    way: ReadonlyArray<string>,
    before: ReadonlyArray<AutomationTryStep>,
    path: ReadonlyArray<AutomationTryStep>,
  ) => {
    const { sure, doubt, from } = sureSteps(graph, before, path);
    const maybe = from === null ? [] : writesFrom(graph, from);
    paths.push({ refused, after: after.slice(0, -1), sure, doubt, maybe });
    for (const { tried, step } of sure) {
      if (step.type !== "approval") continue;
      const led = [...before, ...path.slice(0, path.indexOf(tried) + 1)];
      refuse({ id: step.id, after, way, led });
    }
    if (from === null) return;
    const met = maybe.flatMap(({ id, type }): ReadonlyArray<Met> => {
      if (type !== "approval") return [];
      const led = [...before, ...sure.map(({ tried }) => tried), ...mayLead(graph, from, id)];
      return [{ id, after, way, led: [...led, { step: id, outcome: "held" }] }];
    });
    maybeMet = [...maybeMet, ...met];
  };
  follow(null, [], [], [], trial.steps);
  // A refusal told for sure on one way says what it leads to on the ways that are not.
  for (;;) {
    const isTold = ({ id }: Met) => paths.some(({ refused }) => refused === id);
    const next = maybeMet.find(isTold);
    if (next === undefined) break;
    maybeMet = maybeMet.filter((each) => each !== next);
    refuse(next);
  }
  return [
    ...paths.filter(({ refused }) => refused === null || !beyond.has(refused)),
    ...graph.steps.flatMap(({ id, type }) => {
      const to = type === "approval" && beyond.has(id) ? refusedTo(id) : undefined;
      return to === undefined ? [] : [untold(id, to, [])];
    }),
  ];
}

/**
 * The refusals to tell, `lines` being what each leads to. One with no `after` holds for every way
 * to its approval but those told apart.
 */
export function refusalsTold<Path extends Pick<ForRealPath, "after" | "refused">>(
  refusals: ReadonlyArray<Path & { readonly lines: ReadonlyArray<string> }>,
) {
  const same = (one: { readonly lines: ReadonlyArray<string> }, other: typeof one) =>
    one.lines.join("\n") === other.lines.join("\n");
  const told: Array<Path & { readonly lines: ReadonlyArray<string> }> = [];
  for (const id of new Set(refusals.map(({ refused }) => refused))) {
    const own = refusals.filter(({ refused }) => refused === id);
    const [first] = own;
    if (first === undefined) continue;
    if (own.every((each) => same(each, first))) {
      told.push({ ...first, after: [] });
      continue;
    }
    const usual = own.filter(({ after }) => after.length === 0);
    told.push(
      ...own.filter(
        (each, at) =>
          !usual.some((other) => other !== each && each.after.length > 0 && same(each, other)) &&
          own.findIndex(
            (other) => other.after.join(" ") === each.after.join(" ") && same(each, other),
          ) === at,
      ),
    );
  }
  return told;
}

/** Every step a try met, on the way everything is approved first. */
export const triedSteps = (trial: AutomationTryResult) => [
  ...trial.steps,
  ...(trial.refusals ?? []).flatMap((refusal) => refusal.steps),
];
