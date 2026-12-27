// What a bot's proposal changes, for its owner to decide on: nothing of it may go unsaid.
import {
  AUTOMATION_TRIGGER_ID,
  type AutomationGraph,
  type AutomationProposal,
  type AutomationStep,
  type AutomationStepType,
  type AutomationTrigger,
  type AutomationTriggerType,
} from "@yunoo/contracts";
import type * as Schema from "effect/Schema";

import type { Place } from "./automationCanvas.logic";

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

/**
 * The settings the panel of each step and start has a field for, in plain sight. Any other one is
 * said in words, one a newer format adds included: an approval that passes by itself, or a bot that
 * no longer asks before it acts, must not be found out later.
 */
const SHOWN: Readonly<Record<AutomationStepType | AutomationTriggerType, ReadonlyArray<string>>> = {
  manual: [],
  interval: ["everyMinutes"],
  time: ["time", "weekdays", "timeZone"],
  issueOpened: ["project", "labels"],
  issueChanged: ["project", "change", "to"],
  pullRequestOpened: ["project", "labels"],
  // Its fields show once it is an automation, whose address and key they are.
  webhook: [],
  condition: ["match", "rules"],
  wait: ["duration"],
  notify: ["message"],
  approval: ["question", "approveLabel", "refuseLabel"],
  workflow: ["workflow"],
  // Its action chooses its fields: the ones it does not show do nothing.
  issue: [
    "action",
    "project",
    "issue",
    "body",
    "issueTitle",
    "state",
    "priority",
    "labels",
    "assignee",
  ],
  // Its project, its permissions and its time are folded away under "Advanced options".
  bot: ["bot", "brief", "answers"],
  pullRequest: ["action", "project", "pullRequest", "body", "labels"],
};

const isShown = (part: AutomationStep | AutomationTrigger, name: string) =>
  name === "title" ||
  (part.type !== "unsupported" &&
    SHOWN[part.type].includes(name) &&
    // The panel knows the bots of this machine only.
    !(part.type === "bot" && name === "bot" && part.environment !== undefined));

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
const settingsOf = (part: AutomationStep | AutomationTrigger | null): Settings =>
  part === null ? {} : Object.fromEntries(Object.entries(part));

const unseenOf = (part: AutomationStep | AutomationTrigger | null) =>
  part === null
    ? []
    : settingsBetween({}, settingsOf(part)).filter(({ name }) => !isShown(part, name));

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
): ReadonlyArray<GraphChange> {
  const changes: Array<GraphChange> = [];
  const isOther = before.trigger?.type !== after.trigger?.type;
  const ofStart = settingsBetween(
    isOther ? {} : settingsOf(before.trigger),
    settingsOf(after.trigger),
  );
  if (isOther || ofStart.length > 0) {
    changes.push({
      kind: "start",
      start: after.trigger,
      isOther,
      settings: isOther ? unseenOf(after.trigger) : ofStart,
    });
  }
  const was = new Map(before.steps.map((step) => [step.id, step]));
  // Of another type under the same id, it is another step.
  const isKept = (step: AutomationStep) => was.get(step.id)?.type === step.type;
  const kept = new Set(after.steps.filter(isKept).map((step) => step.id));
  for (const step of after.steps) {
    const known = was.get(step.id);
    if (known === undefined || !kept.has(step.id)) {
      changes.push({ kind: "added", step, unseen: unseenOf(step) });
      continue;
    }
    const settings = settingsBetween(settingsOf(known), settingsOf(step));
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

/** What a new automation sets that its canvas and its panels do not show. */
export function unseenSettings(graph: AutomationGraph): ReadonlyArray<GraphChange> {
  const settings = unseenOf(graph.trigger);
  return [
    ...(settings.length === 0
      ? []
      : [{ kind: "start" as const, start: graph.trigger, isOther: true, settings }]),
    ...graphChanges({ trigger: graph.trigger, steps: [], links: [] }, graph).filter(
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
export function reviewedChange({
  automation,
  graph,
}: Pick<AutomationProposal, "automation" | "graph">): ReviewedChange {
  if (automation === null) return { byBot: [], byOwner: [], marks: new Map() };
  const draft = automation.draft.graph;
  const byBot = graphChanges(draft, graph);
  const byOwner = automation.published === null ? [] : graphChanges(automation.published, draft);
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
