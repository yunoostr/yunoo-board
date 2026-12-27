import {
  AUTOMATION_TRIGGER_ID,
  type AutomationGraph,
  type AutomationStep,
  automationGraphText,
  automationStepValues,
  type AutomationTryResult,
  type AutomationTryStep,
  isAutomationReferencePart,
} from "@yunoo/contracts";

/** Whether two graphs say the same, whatever order their fields were written in. */
export const sameGraph = (left: AutomationGraph | null, right: AutomationGraph | null) =>
  automationGraphText(left) === automationGraphText(right);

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

/**
 * Every step a run can reach, in the order it comes to them. `isMaybe`: only a path chosen on the
 * way leads there.
 */
export function stepsAhead(graph: AutomationGraph) {
  const isSure = new Set([AUTOMATION_TRIGGER_ID]);
  for (const at of isSure) {
    for (const { branch, from, to } of graph.links) {
      if (from === at && branch === undefined) isSure.add(to);
    }
  }
  return [...reachedFrom(graph, AUTOMATION_TRIGGER_ID)].flatMap((id) => {
    const step = graph.steps.find((each) => each.id === id);
    return step === undefined ? [] : [{ step, isMaybe: !isSure.has(id) }];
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
