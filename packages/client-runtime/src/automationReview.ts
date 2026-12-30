// What a bot's proposal changes, for its owner to decide on: nothing of it may go unsaid.
import {
  AUTOMATION_TRIGGER_ID,
  type AutomationGraph,
  type AutomationProposal,
  type AutomationStep,
  type AutomationStepType,
  type AutomationTrigger,
  type AutomationTriggerType,
  type AutomationValue,
  isAutomationReferencePart,
  isAutomationStartedByOthers,
  isRuntimeModeAbove,
  RuntimeMode,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";

import { type CanvasNode, canvasTree, type Place } from "./automationTree.ts";

/** One setting of a step or of a start that is not what it was; null where it had, or has, none. */
export interface SettingChange {
  readonly name: string;
  readonly before: Schema.Json | null;
  readonly after: Schema.Json | null;
}

export type GraphChange =
  | {
      readonly kind: "added";
      readonly step: AutomationStep;
      /** Those of its settings its panel does not show. */
      readonly unseen: ReadonlyArray<SettingChange>;
      /** The other places that lead to it, where it is told under one of them only. */
      readonly alsoAfter?: ReadonlyArray<Place>;
    }
  | { readonly kind: "removed"; readonly step: AutomationStep }
  | {
      readonly kind: "changed";
      readonly step: AutomationStep;
      readonly settings: ReadonlyArray<SettingChange>;
    }
  | {
      readonly kind: "start";
      readonly start: AutomationTrigger | null;
      /** What starts it is of another kind: its settings are all new. */
      readonly isOther: boolean;
      readonly settings: ReadonlyArray<SettingChange>;
    }
  /** What comes after a step both have, or after the start, is not what it was; none: it ends. */
  | {
      readonly kind: "path";
      readonly place: Place;
      readonly to: ReadonlyArray<AutomationStep>;
    }
  /** A setting of the whole automation. */
  | { readonly kind: "whole"; readonly setting: SettingChange };

type Settings = { readonly [name: string]: Schema.Json | undefined };

type BotStep = Extract<AutomationStep, { readonly type: "bot" }>;
/** The permissions of a step's bot itself, when they are known here. */
export type OwnRights = (step: BotStep) => RuntimeMode | undefined;
/** In place of permissions this machine does not know: whatever the bot has. */
export const ITS_OWN = "own";
const isRuntimeMode = Schema.is(RuntimeMode);

/** Whether a step acts on what started the automation: its address, and nothing else. */
export const isStartingItem = (value: AutomationValue | undefined) =>
  value?.length === 1 &&
  value.every(
    (part) =>
      isAutomationReferencePart(part) &&
      part.ref.step === AUTOMATION_TRIGGER_ID &&
      part.ref.path.join(".") === "url",
  );

/**
 * The settings the panel of each step and start shows whole, in plain sight. Any other one is
 * said in words, one a newer format adds included: an approval that passes by itself, or a bot that
 * no longer asks before it acts, must not be found out later. What decides of a run is said even so:
 * a field may not know how to show what a bot wrote in it.
 */
export const SHOWN: Readonly<
  Record<AutomationStepType | AutomationTriggerType, ReadonlyArray<string>>
> = {
  manual: [],
  interval: ["everyMinutes"],
  time: ["time", "weekdays", "timeZone"],
  issueOpened: ["project", "labels"],
  issueChanged: ["project", "change", "to"],
  pullRequestOpened: ["project", "labels"],
  // No bot may change a scheduled task's own parts: they are said in words, all of them.
  scheduledTask: [],
  prompt: [],
  // Its fields show once it is an automation, whose address and key they are.
  webhook: [],
  condition: [],
  wait: ["duration"],
  notify: ["message"],
  approval: ["question", "approveLabel", "refuseLabel"],
  workflow: ["workflow"],
  // Its action chooses its fields: the ones it does not show do nothing. The project it writes in
  // is said in words.
  issue: ["action", "issue", "body", "issueTitle", "state", "priority", "labels", "assignee"],
  // Its project, its permissions and its time are folded away under "Advanced options".
  bot: ["bot", "brief", "answers"],
  pullRequest: ["action", "pullRequest", "body", "labels"],
};

const isShown = (
  part: AutomationStep | AutomationTrigger,
  name: string,
  { trigger }: AutomationGraph,
) => {
  if (name === "title") return true;
  if (part.type === "unsupported" || !SHOWN[part.type].includes(name)) return false;
  switch (`${part.type}.${name}`) {
    // The panel knows the bots of this machine only.
    case "bot.bot":
      return part.type !== "bot" || part.environment === undefined;
    case "issue.issue":
      return (
        part.type !== "issue" ||
        part.action === "create" ||
        (isStartingItem(part.issue) &&
          (trigger?.type === "issueOpened" || trigger?.type === "issueChanged"))
      );
    case "pullRequest.pullRequest":
      return (
        part.type !== "pullRequest" ||
        (isStartingItem(part.pullRequest) && trigger?.type === "pullRequestOpened")
      );
    default:
      return true;
  }
};

const asText = (value: Schema.Json | undefined) =>
  JSON.stringify(value ?? null, (_key, field: Schema.Json) =>
    typeof field === "object" && field !== null && !Array.isArray(field)
      ? Object.fromEntries(
          Object.entries(field).sort(([left], [right]) => left.localeCompare(right)),
        )
      : field,
  );

/** The settings of `after` that are not those of `before`, those taken away included. */
const settingsBetween = (before: Settings, after: Settings): ReadonlyArray<SettingChange> =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((name) => name !== "id" && name !== "type")
    .filter((name) => asText(before[name]) !== asText(after[name]))
    .map((name) => ({ name, before: before[name] ?? null, after: after[name] ?? null }));

// A step or a start of a newer version keeps what it is in `original`: it is told as one setting.
const writtenIn = (part: AutomationStep | AutomationTrigger | null): Settings =>
  part === null ? {} : Object.fromEntries(Object.entries(part));

/** What the bot of a step may do on a run, as the server works it out: never more than its own. */
const rightsOf = (step: BotStep, { trigger }: AutomationGraph, ownRights: OwnRights) => {
  const own = ownRights(step);
  const asked =
    step.runtimeMode ?? (isAutomationStartedByOthers(trigger) ? "approval-required" : undefined);
  if (asked === undefined) return own ?? ITS_OWN;
  return own !== undefined && isRuntimeMode(asked) && isRuntimeModeAbove(asked, own) ? own : asked;
};

/** The settings of a step as a run takes them: what it leaves out and still decides is there. */
const settingsOf = (step: AutomationStep, graph: AutomationGraph, ownRights: OwnRights): Settings =>
  step.type === "bot"
    ? { ...writtenIn(step), runtimeMode: rightsOf(step, graph, ownRights) }
    : step.type === "condition" && step.rules.length > 1
      ? { ...writtenIn(step), match: step.match ?? "all" }
      : writtenIn(step);

const unseenOf = (
  part: AutomationStep | AutomationTrigger,
  settings: Settings,
  graph: AutomationGraph,
) => settingsBetween({}, settings).filter(({ name }) => !isShown(part, name, graph));

const unseenOfStart = (graph: AutomationGraph) =>
  graph.trigger === null ? [] : unseenOf(graph.trigger, writtenIn(graph.trigger), graph);

/** The first steps among `known` that `place` leads to, whatever is in between. */
function leadsTo(graph: AutomationGraph, place: Place, known: ReadonlySet<string>) {
  const found = new Set<string>();
  const seen = new Set<string>();
  const next = graph.links
    .filter((link) => link.from === place.from && link.branch === place.branch)
    .map((link) => link.to);
  for (let at = next.pop(); at !== undefined; at = next.pop()) {
    if (seen.has(at)) continue;
    seen.add(at);
    if (known.has(at)) found.add(at);
    else for (const link of graph.links) if (link.from === at) next.push(link.to);
  }
  return found;
}

/** What `after` changes of `before`, the start first, then each step in the order it is drawn. */
export function graphChanges(
  before: AutomationGraph,
  after: AutomationGraph,
  ownRights: OwnRights,
): ReadonlyArray<GraphChange> {
  const changes: Array<GraphChange> = [];
  const isOther = before.trigger?.type !== after.trigger?.type;
  const ofStart = settingsBetween(
    isOther ? {} : writtenIn(before.trigger),
    writtenIn(after.trigger),
  );
  if (isOther || ofStart.length > 0) {
    changes.push({
      kind: "start",
      start: after.trigger,
      isOther,
      settings: isOther ? unseenOfStart(after) : ofStart,
    });
  }
  const was = new Map(before.steps.map((step) => [step.id, step]));
  // Of another type under the same id, it is another step.
  const isKept = (step: AutomationStep) => was.get(step.id)?.type === step.type;
  const kept = new Set(after.steps.filter(isKept).map((step) => step.id));
  for (const step of after.steps) {
    const known = was.get(step.id);
    if (known === undefined || !kept.has(step.id)) {
      const unseen = unseenOf(step, settingsOf(step, after, ownRights), after);
      changes.push({ kind: "added", step, unseen });
      continue;
    }
    const then = settingsOf(known, before, ownRights);
    const now = settingsOf(step, after, ownRights);
    // One written otherwise that comes to the same is told too: it may not always.
    const settings = [
      ...settingsBetween(then, now),
      ...settingsBetween(writtenIn(known), writtenIn(step)).flatMap(({ name }) =>
        asText(then[name]) === asText(now[name])
          ? [{ name, before: then[name] ?? null, after: now[name] ?? null }]
          : [],
      ),
    ];
    if (settings.length > 0) changes.push({ kind: "changed", step, settings });
  }
  for (const step of before.steps) {
    if (!kept.has(step.id)) changes.push({ kind: "removed", step });
  }
  const places = [AUTOMATION_TRIGGER_ID, ...kept].flatMap((from) =>
    [
      ...new Set(
        [...before.links, ...after.links].flatMap((link) =>
          link.from === from ? [link.branch] : [],
        ),
      ),
    ].map((branch): Place => ({
      from,
      ...(branch === "yes" || branch === "no" ? { branch } : {}),
    })),
  );
  for (const place of places) {
    const then = leadsTo(before, place, kept);
    const now = leadsTo(after, place, kept);
    if (then.size === now.size && [...then].every((id) => now.has(id))) continue;
    changes.push({ kind: "path", place, to: after.steps.filter((step) => now.has(step.id)) });
  }
  const { trigger: _t, steps: _s, links: _l, ...wholeBefore } = before;
  const { trigger: _t2, steps: _s2, links: _l2, ...wholeAfter } = after;
  return [
    ...changes,
    ...settingsBetween(wholeBefore, wholeAfter).map((setting) => ({
      kind: "whole" as const,
      setting,
    })),
  ];
}

/** Steps told one after the other, in the order they run, then what comes after the last one. */
export interface ToldChain {
  readonly rows: ReadonlyArray<GraphChange>;
  /** One for each answer of a question, else a single one. */
  readonly next: ReadonlyArray<ToldPath>;
}

export type ToldPath =
  | { readonly kind: "chain"; readonly place: Place; readonly chain: ToldChain }
  /** It goes on with a step told elsewhere. */
  | { readonly kind: "joins"; readonly place: Place; readonly step: AutomationStep }
  | { readonly kind: "end"; readonly place: Place };

/** The steps from `node` down to the first question, or to the end. */
export function trunkOf(node: CanvasNode): ReadonlyArray<CanvasNode> {
  const trunk = [node];
  for (let at = node; at.paths.length === 1;) {
    const [path] = at.paths;
    if (path?.kind !== "step") break;
    at = path.node;
    trunk.push(at);
  }
  return trunk;
}

/** The other places that lead to each step the start leads to, by its id. */
function joinsUnder(node: CanvasNode, found = new Map<string, Array<Place>>()) {
  for (const path of node.paths) {
    if (path.kind === "step") joinsUnder(path.node, found);
    if (path.kind === "joins") {
      found.set(path.step.id, [...(found.get(path.step.id) ?? []), path.place]);
    }
  }
  return found;
}

const told = (settings: Settings) =>
  settingsBetween({}, settings).filter(({ name }) => name !== "title");

/** Every setting of a step, as a run takes them, but for its name. */
export const stepSettings = (step: AutomationStep, graph: AutomationGraph, ownRights: OwnRights) =>
  told(settingsOf(step, graph, ownRights));

/** The same of what starts an automation. */
export const startSettings = (start: AutomationTrigger) => told(writtenIn(start));

/**
 * A new automation told whole, where no canvas shows it: its start, then its steps in the order
 * they run, those of an answer under that answer, each with every setting. Its bot wrote its
 * names: what it does never rests on them.
 */
export function wholeAutomation(graph: AutomationGraph, ownRights: OwnRights) {
  const { links, steps, trigger } = graph;
  const { loose, root } = canvasTree(graph);
  const joins = joinsUnder(root);
  const rowOf = ({ id, step }: CanvasNode): GraphChange =>
    step === null
      ? { kind: "start", start: trigger, isOther: true, settings: told(writtenIn(trigger)) }
      : {
          kind: "added",
          step,
          unseen: told(settingsOf(step, graph, ownRights)),
          alsoAfter: joins.get(id) ?? [],
        };
  const chainOf = (node: CanvasNode): ToldChain => {
    const trunk = trunkOf(node);
    return {
      rows: trunk.map(rowOf),
      next: (trunk.at(-1) ?? node).paths.map((path) =>
        path.kind === "step"
          ? { kind: "chain", place: path.place, chain: chainOf(path.node) }
          : path,
      ),
    };
  };
  return {
    chain: chainOf(root),
    /** Those nothing starts. */
    loose: loose.map(chainOf),
    /** The settings of the whole automation. */
    whole: graphChanges({ links, steps, trigger }, graph, ownRights),
  };
}

/** What a new automation sets that its canvas and its panels do not show. */
export function unseenSettings(
  graph: AutomationGraph,
  ownRights: OwnRights,
): ReadonlyArray<GraphChange> {
  const settings = unseenOfStart(graph);
  return [
    ...(settings.length === 0
      ? []
      : [{ kind: "start" as const, start: graph.trigger, isOther: true, settings }]),
    ...graphChanges({ trigger: graph.trigger, steps: [], links: [] }, graph, ownRights).filter(
      (change) => change.kind === "whole" || (change.kind === "added" && change.unseen.length > 0),
    ),
  ];
}

/** A step the canvas marks, and who made it so. */
export interface StepMark {
  readonly kind: "added" | "changed";
  readonly by: "bot" | "owner";
}

export interface ReviewedChange {
  /** What the bot changes of the owner's draft. */
  readonly byBot: ReadonlyArray<GraphChange>;
  /** What the owner had changed and not applied: applying the proposal runs it too. */
  readonly byOwner: ReadonlyArray<GraphChange>;
  readonly marks: ReadonlyMap<string, StepMark>;
}

/**
 * A change to an automation, against what runs. The bot began from the owner's draft: what that
 * held already is told apart. One that never ran is compared to its draft.
 */
export function reviewedChange(
  { automation, graph }: Pick<AutomationProposal, "automation" | "graph">,
  ownRights: OwnRights,
): ReviewedChange {
  if (automation === null) return { byBot: [], byOwner: [], marks: new Map() };
  const draft = automation.draft.graph;
  const byBot = graphChanges(draft, graph, ownRights);
  const byOwner =
    automation.published === null ? [] : graphChanges(automation.published, draft, ownRights);
  const marked = (changes: ReadonlyArray<GraphChange>, by: StepMark["by"]) =>
    changes.flatMap((change): ReadonlyArray<readonly [string, StepMark]> => {
      switch (change.kind) {
        case "added":
          return [[change.step.id, { kind: "added", by }]];
        case "changed":
          return [[change.step.id, { kind: "changed", by }]];
        case "start":
          return [[AUTOMATION_TRIGGER_ID, { kind: "changed", by }]];
        default:
          return [];
      }
    });
  return { byBot, byOwner, marks: new Map([...marked(byOwner, "owner"), ...marked(byBot, "bot")]) };
}

/** How a text changed: words taken out, words put in, between what stayed at both ends. */
export interface TextChange {
  readonly removed: string;
  readonly added: string;
}

/** The part of a text that is not what it was, cut between words. */
export function textChange(before: string, after: string): TextChange {
  const was = before.split(/(\s+)/);
  const now = after.split(/(\s+)/);
  let start = 0;
  while (start < was.length && start < now.length && was[start] === now[start]) start += 1;
  let end = 0;
  while (
    end < was.length - start &&
    end < now.length - start &&
    was[was.length - 1 - end] === now[now.length - 1 - end]
  ) {
    end += 1;
  }
  const middle = (words: ReadonlyArray<string>) =>
    words
      .slice(start, words.length - end)
      .join("")
      .trim();
  return { removed: middle(was), added: middle(now) };
}
