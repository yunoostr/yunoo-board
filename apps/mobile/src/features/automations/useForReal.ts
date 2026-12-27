import {
  AUTOMATION_ISSUE_ACTIONS,
  AUTOMATION_PULL_REQUEST_ACTIONS,
  type AutomationGraph,
  type AutomationStep,
  type AutomationTryResult,
  type AutomationTryStep,
} from "@yunoo/contracts";
import { useGT } from "gt-react-native";

import {
  type Doubt,
  type ForRealPath,
  forRealPaths,
  refusalsTold,
  stepsAhead,
  triedSteps,
} from "./automationForReal.logic";
import {
  isBotGone,
  type StepBots,
  useStepAction,
  useStepName,
  useToWrite,
  useValueText,
  type Writes,
  writesElsewhere,
} from "./automationStepText";
import { useConjunction } from "./automationText";

/** A step of the list, as it will write. */
export interface ToWriteLine extends Writes {
  readonly step: AutomationStep;
  readonly tried: AutomationTryStep | null;
  /** The way it is on is only known once it runs. */
  readonly isMaybe: boolean;
}

/** Steps told together, under what leads to them; the first ones have no title. */
export interface ToWriteGroup {
  /** Its place among them all. */
  readonly id: string;
  readonly title: string | null;
  readonly lines: ReadonlyArray<ToWriteLine>;
}

/** All a run will do, as its owner is asked to agree to it. */
export interface ForReal {
  /** The issue or the pull request all of it is about; null when it writes elsewhere too. */
  readonly onItem: string | null;
  readonly groups: ReadonlyArray<ToWriteGroup>;
  readonly writes: boolean;
}

/** What keeps a graph from being run by hand: a step to set up, or one this version cannot do. */
export function graphTrouble(graph: AutomationGraph, bots: StepBots): "unset" | "unknown" | null {
  const isUnset = graph.steps.some(
    (step) =>
      ((step.type === "issue" || step.type === "pullRequest") && (step.action ?? "") === "") ||
      (step.type === "bot" && (step.bot === undefined || isBotGone(bots, step))),
  );
  if (isUnset) return "unset";
  return hasUnknownStep(graph) ? "unknown" : null;
}
/** Whether a step is one this version cannot do: it could write anything. */
export const hasUnknownStep = (graph: AutomationGraph) =>
  graph.steps.some(
    (step) =>
      step.type === "unsupported" ||
      (step.type === "issue" && !ISSUE_ACTIONS.has(step.action ?? "")) ||
      (step.type === "pullRequest" && !PULL_REQUEST_ACTIONS.has(step.action ?? "")),
  );
const ISSUE_ACTIONS: ReadonlySet<string> = new Set(AUTOMATION_ISSUE_ACTIONS);
const PULL_REQUEST_ACTIONS: ReadonlySet<string> = new Set(AUTOMATION_PULL_REQUEST_ACTIONS);

/** The step a try stopped on: past it, nothing was shown. */
export const tryStoppedAt = (trial: AutomationTryResult) =>
  triedSteps(trial).find((each) => each.outcome === "failed");

/** Reads out of a try all that a run for real writes, asks or may do, in its order. */
export function useForReal(graph: AutomationGraph, bots: StepBots) {
  const gt = useGT();
  const listOf = useConjunction();
  const stepName = useStepName(bots);
  const toWrite = useToWrite(graph, bots);
  const nameOf = (id: string) => {
    const step = graph.steps.find((each) => each.id === id);
    return step === undefined ? gt`Start` : stepName(step);
  };
  const goesBy = ({ step, by }: Doubt) =>
    by === "untold"
      ? gt`What comes next, which is not known in advance`
      : by === "answers"
        ? gt`Then what comes next, by what “${{ name: nameOf(step) }}” answers`
        : by === "does"
          ? gt`Then what comes next, by what “${{ name: nameOf(step) }}” changes`
          : gt`Then what comes next, by what “${{ name: nameOf(step) }}” gives at that moment`;

  return (trial: AutomationTryResult): ForReal => {
    type Told = Omit<ToWriteGroup, "id">;
    const groupsOf = ({ sure, doubt, maybe }: ForRealPath): ReadonlyArray<Told> => {
      const groups: Array<{ readonly title: string | null; readonly lines: Array<ToWriteLine> }> = [
        { title: null, lines: [] },
      ];
      for (const { tried, step, textBy } of sure) {
        const does = tried.outcome === "read" ? null : toWrite({ step, tried, textBy }, trial);
        if (does === null) continue;
        groups.at(-1)?.lines.push({ ...does, step, tried, isMaybe: false });
        if (step.type === "approval") {
          groups.push({ title: gt`If you say yes to “${{ name: nameOf(step.id) }}”:`, lines: [] });
        }
      }
      // Said yes to, an approval nothing comes after leads to nothing more.
      if (groups.at(-1)?.lines.length === 0 && groups.length > 1 && maybe.length === 0) {
        groups.pop();
      }
      if (doubt !== null && maybe.length > 0) {
        const lines = maybe.flatMap((step) => {
          const does = toWrite({ step, tried: null }, trial);
          return does === null ? [] : [{ ...does, step, tried: null, isMaybe: true }];
        });
        groups.push({ title: goesBy(doubt), lines });
      }
      // The title of a yes stays, whatever comes under it: the doubt after it hangs on that yes.
      return groups.filter(({ title, lines }) => title !== null || lines.length > 0);
    };
    const [approved, ...refusals] = forRealPaths(graph, trial).map((path) => ({
      ...path,
      groups: groupsOf(path),
    }));
    const refused = refusalsTold(
      refusals.map((path) => ({
        ...path,
        // Two refusals that read the same are told once.
        lines: path.groups.flatMap(({ title, lines }) => [
          title ?? "",
          ...lines.map(({ action, text, more }) => JSON.stringify([action, text, more])),
        ]),
      })),
    ).flatMap(({ refused: id, after, groups }): ReadonlyArray<Told> => {
      const name = nameOf(id ?? "");
      const [first, ...others] = groups;
      return [
        {
          title:
            after.length === 0
              ? gt`If you say no to “${{ name }}”:`
              : gt`If you say no to “${{ name }}”, after a no to ${{ names: listOf(after.map((each) => gt`“${{ name: nameOf(each) }}”`)) }}:`,
          lines: first?.title === null ? first.lines : [],
        },
        ...(first === undefined || first.title === null ? others : groups),
      ];
    });
    const groups = [...(approved?.groups ?? []), ...refused].map((group, at) => ({
      ...group,
      id: String(at),
    }));
    const lines = groups.flatMap((group) => group.lines);
    const isOnItem =
      lines.some(({ step }) => step.type === "issue" || step.type === "pullRequest") &&
      !lines.some((line) => writesElsewhere(line, trial));
    return {
      onItem: isOnItem ? trial.on : null,
      groups,
      writes: lines.some((line) => line.writes),
    };
  };
}

/** Every step of a graph with what it writes, by its settings alone: for one that cannot be tried. */
export function useBySettings(graph: AutomationGraph, bots: StepBots): ReadonlyArray<ToWriteLine> {
  const stepName = useStepName(bots);
  const stepAction = useStepAction(bots);
  const toWrite = useToWrite(graph, bots);
  const valueText = useValueText(graph, (name) => `[${name}]`);
  /** What a step hands to something that works by itself; null for one that writes itself. */
  const handed = (step: AutomationStep) => {
    switch (step.type) {
      case "bot":
        return valueText(step.brief);
      case "prompt":
        return (step.prompt ?? "").trim();
      case "workflow":
        return valueText(step.payload);
      default:
        return null;
    }
  };
  return stepsAhead(graph).map(({ step, isMaybe }) => {
    const does = toWrite({ step, tried: null }, { on: null, steps: [] }) ?? {
      action: stepName(step),
      text: "",
      more: [],
      writes: false,
    };
    const text = handed(step);
    return {
      ...does,
      ...(text === null
        ? {}
        : { action: stepAction(step, null) ?? does.action, text, more: [does.text] }),
      step,
      tried: null,
      isMaybe,
    };
  });
}
