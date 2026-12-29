import {
  AUTOMATION_TRIGGER_ID,
  type AutomationGraph,
  type AutomationReference,
  isAutomationReferencePart,
  type AutomationStep,
  type AutomationTryResult,
  type AutomationTryStep,
  type AutomationValue,
  type EnvironmentId,
  isAutomationTextPart,
} from "@yunoo/contracts";
import { findProjectByPath } from "@yunoo/client-runtime/state/projects";
import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import { isWindowsDrivePath } from "@yunoo/shared/path";
import { useAtomValue } from "@effect/atom-react";
import { part, plural, useGT } from "gt-react-native";

import { botEnvironmentsAtom } from "../../state/bot-directory";
import { useProjects } from "../../state/entities";
import { triedSteps } from "./automationForReal.logic";
import { useInfoNames } from "./automationInfos";
import { useOpening } from "./automationRunText";

/** The bots the steps of an automation can name: those of its machine, and of the linked ones. */
export interface StepBots {
  /** The machine the automation runs on. */
  readonly environmentId: EnvironmentId;
  readonly machines: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly bots: ReadonlyArray<ShownBot> | null;
    /** Kept from before, until the server sends its bots again. */
    readonly fromCache: boolean;
  }>;
}

export function useStepBots(environmentId: EnvironmentId): StepBots {
  return { environmentId, machines: useAtomValue(botEnvironmentsAtom) };
}

/** The machine the bot of a step lives on: two machines can have a bot of the same id. */
const homeOf = (bots: StepBots, step: AutomationStep) => {
  const home = step.type === "bot" ? (step.environment ?? bots.environmentId) : bots.environmentId;
  return bots.machines.find((each) => each.environmentId === home);
};

/** The bot a step names, with its machine; undefined when this phone does not know it. */
export function botOf(bots: StepBots, step: AutomationStep) {
  if (step.type !== "bot" && step.type !== "prompt") return undefined;
  const home = homeOf(bots, step);
  const bot = home?.bots?.find((each) => each.id === step.bot);
  return home === undefined || bot === undefined
    ? undefined
    : { environmentId: home.environmentId, bot };
}

/** Whether the step names a bot that was deleted. */
export function isBotGone(bots: StepBots, step: AutomationStep) {
  if ((step.type !== "bot" && step.type !== "prompt") || step.bot === undefined) return false;
  const home = homeOf(bots, step);
  // None is held to be deleted before its machine has sent its bots.
  const isLoaded = home !== undefined && home.bots !== null && !home.fromCache;
  return isLoaded && botOf(bots, step) === undefined;
}

/** A length of time: "1 hour", "2 days". */
export function useDuration() {
  const gt = useGT();
  return (count: number, unit: string) => {
    switch (unit) {
      case "minutes":
        return gt`${plural({ count }, { one: part`${{ count }} minute`, other: part`${{ count }} minutes` })}`;
      case "hours":
        return gt`${plural({ count }, { one: part`${{ count }} hour`, other: part`${{ count }} hours` })}`;
      case "days":
        return gt`${plural({ count }, { one: part`${{ count }} day`, other: part`${{ count }} days` })}`;
      default:
        return `${count} ${unit}`;
    }
  };
}

/** A project by its id, or by its folder on the automation's machine. */
export function useProjectAt(environmentId: EnvironmentId) {
  const projects = useProjects().filter((each) => each.environmentId === environmentId);
  return (project: string | undefined) =>
    project === undefined
      ? undefined
      : project.startsWith("/") || isWindowsDrivePath(project)
        ? findProjectByPath(projects, project)
        : projects.find((each) => each.id === project);
}

/** A step's name: its owner's, else what it does. */
export function useStepName(bots: StepBots) {
  const gt = useGT();
  const duration = useDuration();
  const usual = (step: AutomationStep): string => {
    switch (step.type) {
      case "notify":
        return gt`Notify me`;
      case "approval":
        return gt`Ask for my approval`;
      case "condition":
        return gt`Two paths`;
      case "bot":
        return botOf(bots, step)?.bot.name ?? gt`A bot`;
      case "prompt":
        return step.threadTitle || gt`Send a prompt`;
      case "wait":
        return gt`Wait ${{ duration: duration(step.duration?.amount ?? 1, step.duration?.unit ?? "hours") }}`;
      case "workflow":
        return gt`Run a workflow`;
      case "issue":
        switch (step.action ?? "read") {
          case "read":
            return gt`Read the issue`;
          case "comment":
            return gt`Comment on the issue`;
          case "setState":
            return gt`Move the issue to ${{ state: step.state ?? "…" }}`;
          case "setPriority":
            return gt`Set the issue's priority`;
          case "replaceLabels":
            return gt`Set the issue's labels`;
          case "replaceAssignees":
            return gt`Assign the issue`;
          case "create":
            return gt`File an issue`;
          default:
            return gt`Act on an issue`;
        }
      case "pullRequest":
        switch (step.action ?? "read") {
          case "read":
            return gt`Read the pull request`;
          case "comment":
            return gt`Comment on the pull request`;
          case "label":
            return gt`Label the pull request`;
          case "merge":
            return gt`Merge the pull request`;
          default:
            return gt`Act on a pull request`;
        }
      default:
        return gt`A step of a newer version`;
    }
  };
  return (step: AutomationStep) => (step.title.trim() === "" ? usual(step) : step.title);
}

/**
 * A setting, whole: its text, with the name of each info an earlier step gives, as `named`
 * writes it among the owner's words.
 */
export function useValueText(
  graph: AutomationGraph | undefined,
  named?: (name: string, reference: AutomationReference) => string,
) {
  const infoName = useInfoNames();
  const nameOf = (reference: AutomationReference) => {
    const { step: from, path } = reference;
    const name = infoName(
      path,
      from === AUTOMATION_TRIGGER_ID
        ? graph?.trigger
        : graph?.steps.find((step) => step.id === from),
    );
    return named === undefined ? name : named(name, reference);
  };
  return (value: AutomationValue | undefined) =>
    (value ?? [])
      .map((part) => (isAutomationTextPart(part) ? part.text : nameOf(part.ref)))
      .join("")
      .trim();
}

/**
 * What a step does, as an action on its item: "Comments on YB-498", "Message in your inbox".
 * Said in the confirmation of a run for real and in what a run did; null for a step that only
 * decides or waits.
 */
export function useStepAction(bots: StepBots) {
  const gt = useGT();
  return (step: AutomationStep, item: string | null): string | null => {
    const issue = item ?? gt`the issue`;
    const pullRequest = item ?? gt`the pull request`;
    switch (step.type) {
      case "notify":
        return gt`Message in your inbox`;
      case "approval":
        return gt`Question in your inbox`;
      case "workflow":
        return gt`Runs the workflow ${{ workflow: step.workflow ?? "…" }}`;
      case "bot": {
        const name = botOf(bots, step)?.bot.name ?? gt`A bot`;
        return item === null ? gt`${{ name }} works` : gt`${{ name }} works on ${{ item }}`;
      }
      case "prompt":
        return gt`Sends its prompt`;
      case "issue":
        switch (step.action) {
          case "read":
            return gt`Reads ${{ item: issue }}`;
          case "comment":
            return gt`Comments on ${{ item: issue }}`;
          case "setState":
            return gt`Moves ${{ item: issue }} to ${{ state: step.state ?? "…" }}`;
          case "setPriority":
            return gt`Sets the priority of ${{ item: issue }}`;
          case "replaceLabels":
            return gt`Sets the labels of ${{ item: issue }}`;
          case "replaceAssignees":
            return gt`Assigns ${{ item: issue }}`;
          case "create":
            return gt`Files an issue`;
          default:
            return null;
        }
      case "pullRequest":
        switch (step.action) {
          case "read":
            return gt`Reads ${{ item: pullRequest }}`;
          case "comment":
            return gt`Comments on ${{ item: pullRequest }}`;
          case "label":
            return gt`Labels ${{ item: pullRequest }}`;
          case "merge":
            return gt`Merges ${{ item: pullRequest }}`;
          default:
            return null;
        }
      default:
        return null;
    }
  };
}

/** A step of a confirmation, before the run: what the try showed of it, or its settings alone. */
interface ToWrite {
  readonly step: AutomationStep;
  /** Null for a step the try did not show for sure. */
  readonly tried: AutomationTryStep | null;
  /** The step that gives its text at that moment. */
  readonly textBy?: string | undefined;
}

/** The setting that says which issue or pull request a step acts on; none for one it files. */
const targetOf = (step: AutomationStep) =>
  step.type === "issue" && step.action !== "create"
    ? step.issue
    : step.type === "pullRequest"
      ? step.pullRequest
      : undefined;

/** Whether a step acts on the issue or pull request that started the run. */
const isOnTrigger = (step: AutomationStep) => {
  const [only, ...more] = targetOf(step) ?? [];
  return (
    only !== undefined &&
    more.length === 0 &&
    isAutomationReferencePart(only) &&
    only.ref.step === AUTOMATION_TRIGGER_ID &&
    only.ref.path.join(".") === "url"
  );
};

/** Whether a step writes in an app, on another item than the one that starts the run. */
export const writesElsewhere = (
  { step, tried }: ToWrite,
  trial: Pick<AutomationTryResult, "url">,
) => {
  if (step.type === "bot" || step.type === "prompt" || step.type === "workflow") return true;
  if (step.type !== "issue" && step.type !== "pullRequest") return false;
  if (step.action === "read") return false;
  return tried?.on === undefined ? !isOnTrigger(step) : tried.on.url !== trial.url;
};

/** A priority of an issue, by its name in the app's language. */
export function usePriorityName() {
  const gt = useGT();
  return (priority: string) => {
    switch (priority) {
      case "urgent":
        return gt({ context: "priority of an issue" })`Urgent`;
      case "high":
        return gt({ context: "priority of an issue" })`High`;
      case "medium":
        return gt({ context: "priority of an issue" })`Medium`;
      case "low":
        return gt({ context: "priority of an issue" })`Low`;
      case "none":
        return gt({ context: "priority of an issue" })`None`;
      default:
        return priority;
    }
  };
}

function useStepSettings(graph: AutomationGraph, nameOf: (id: string) => string) {
  const gt = useGT();
  const valueText = useValueText(graph, (name) => `[${name}]`);
  const priorityName = usePriorityName();
  /** The item a step the try did not show acts on, as its settings name it. */
  const itemOf = (step: AutomationStep, trial: AutomationTryResult) => {
    if (isOnTrigger(step)) return trial.on;
    const target = targetOf(step);
    const from = target?.find(isAutomationReferencePart)?.ref.step;
    if (from === undefined) {
      const seen = triedSteps(trial).find((each) => each.step === step.id && each.on !== undefined);
      return (seen?.on?.name ?? valueText(target)) || null;
    }
    return step.type === "issue"
      ? gt`the issue “${{ name: nameOf(from) }}” gives`
      : gt`the pull request “${{ name: nameOf(from) }}” gives`;
  };
  /** What it writes, as the try showed it or by its settings; empty when its action says it all. */
  const writtenBy = (step: AutomationStep, tried: AutomationTryStep | null): string => {
    switch (step.type) {
      case "notify":
        return tried?.text ?? valueText(step.message);
      case "approval":
        return tried?.text ?? valueText(step.question);
      case "pullRequest":
        if (step.action === "merge") return step.mergeMethod ?? "";
        if (step.action === "label") return tried?.text ?? (step.labels ?? []).join(", ");
        return tried?.text ?? valueText(step.body);
      case "issue":
        switch (step.action) {
          // Its action already names the state.
          case "setState":
            return "";
          case "setPriority":
            return priorityName(step.priority ?? "");
          case "replaceLabels":
            return (tried?.text ?? (step.labels ?? []).join(", ")) || gt`None`;
          case "comment":
            return tried?.text ?? valueText(step.body);
          case "create":
            return tried?.text ?? valueText(step.issueTitle);
          default:
            return tried?.text ?? valueText(step.assignee);
        }
      default:
        return "";
    }
  };
  return { valueText, itemOf, writtenBy };
}

/** What a step will write for real: its action, then the text of it as it is. */
export interface Writes {
  readonly action: string;
  readonly text: string;
  readonly more: ReadonlyArray<string>;
  /** False for one left with nothing to write. */
  readonly writes: boolean;
}

/** What a step will write when the automation runs for real, whole; null for one that writes nothing by itself. */
export function useToWrite(graph: AutomationGraph, bots: StepBots) {
  const gt = useGT();
  const duration = useDuration();
  const stepName = useStepName(bots);
  const projectAt = useProjectAt(bots.environmentId);
  const stepAction = useStepAction(bots);
  const opening = useOpening();
  const nameOf = (id: string) => {
    const step = graph.steps.find((each) => each.id === id);
    return step === undefined ? gt`Start` : stepName(step);
  };
  const { valueText, itemOf, writtenBy } = useStepSettings(graph, nameOf);
  return ({ step, tried, textBy }: ToWrite, trial: AutomationTryResult): Writes | null => {
    switch (step.type) {
      case "workflow":
        return {
          action: stepName(step),
          text: opening(gt`works for real, and can write`),
          more: [],
          writes: true,
        };
      case "bot":
      case "prompt":
        return {
          action: stepName(step),
          text: opening(gt`works for real, and can write with its tools`),
          more: [],
          writes: true,
        };
      case "notify":
      case "approval":
      case "issue":
      case "pullRequest":
        break;
      default:
        return null;
    }
    const files = step.type === "issue" && step.action === "create";
    const action = files
      ? gt`Files an issue in ${{ project: projectAt(step.project)?.title ?? step.project ?? "" }}`
      : (stepAction(step, tried?.on?.name ?? itemOf(step, trial)) ?? stepName(step));
    const more =
      step.type === "approval" && step.onTimeout === "approve" && step.timeout !== undefined
        ? [
            gt`No answer within ${{ duration: duration(step.timeout.amount ?? 1, step.timeout.unit ?? "hours") }} counts as a yes`,
          ]
        : [];
    if (textBy !== undefined) {
      return {
        action,
        text: gt`With what “${{ name: nameOf(textBy) }}” gives at that moment, so its text is only known then`,
        more,
        writes: true,
      };
    }
    const text = writtenBy(step, tried).trim();
    // Left empty by its infos, a run skips it.
    const mayBeEmpty =
      (step.type === "issue" || step.type === "pullRequest") &&
      ["comment", "create", "replaceAssignees"].includes(step.action ?? "");
    if (text === "" && mayBeEmpty) {
      return {
        action,
        text: gt`Nothing to write, so nothing is written`,
        more: [],
        writes: false,
      };
    }
    const body = files ? (tried?.body ?? valueText(step.body)).trim() : "";
    return {
      action,
      text,
      more: [...(body === "" ? [] : [gt`Description: ${{ text: body }}`]), ...more],
      writes: true,
    };
  };
}
