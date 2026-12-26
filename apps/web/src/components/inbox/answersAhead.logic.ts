import type {
  AutomationInboxAhead,
  AutomationInboxChange,
  AutomationInboxTarget,
  WorkflowRunDetail,
  WorkflowStepFailure,
} from "@yunoo/contracts";

import { itemName } from "../automations/AutomationLastRun";
import { hasEnded, ranStep } from "../automations/automationRun.logic";

/**
 * Where a change stands: still to come, made for sure, never made, `unknown` when its service did
 * not say whether it went through, or `saidDone` when a person then said it had.
 */
export type Standing = "ahead" | "made" | "saidDone" | "unmade" | "unknown";

export interface StoodChange extends AutomationInboxChange {
  readonly standing: Standing;
  /** Why the run is paused on it. */
  readonly failure?: WorkflowStepFailure;
}

export interface StoodTarget extends Omit<AutomationInboxTarget, "changes"> {
  readonly changes: ReadonlyArray<StoodChange>;
}

const resultOf = (detail: WorkflowRunDetail, step: string) => {
  const result = detail.steps.find((each) => each.name === step)?.result ?? null;
  return typeof result === "object" && result !== null && !Array.isArray(result) ? result : {};
};

const textIn = (detail: WorkflowRunDetail, step: string, field: string) => {
  const found = Object.entries(resultOf(detail, step)).find(([name]) => name === field)?.[1];
  return typeof found === "string" ? found : undefined;
};

/** What a person corrected a step to for this run, once it is done: not what was told to come. */
const correctedOn = (detail: WorkflowRunDetail, step: string) => {
  const result = resultOf(detail, step);
  const corrected = "corrected" in result ? result["corrected"] : null;
  if (typeof corrected !== "object" || corrected === null) return null;
  const labels = "labels" in result ? result["labels"] : undefined;
  const value = [
    "issueTitle" in corrected ? corrected["issueTitle"] : undefined,
    textIn(detail, step, "state"),
    textIn(detail, step, "priority"),
    textIn(detail, step, "assignee"),
    Array.isArray(labels) ? labels.join(", ") : undefined,
  ].find((each) => typeof each === "string");
  const item = "item" in corrected ? corrected["item"] : undefined;
  return {
    item: typeof item === "string" ? item : undefined,
    value: typeof value === "string" ? value : undefined,
  };
};

/** What came of a change, by the step that makes it; none when that step had nothing to write. */
const stoodChange = (
  change: AutomationInboxChange,
  type: "issue" | "pullRequest",
  detail: WorkflowRunDetail,
): ReadonlyArray<StoodChange> => {
  const { step } = change;
  const { status } = detail.run;
  if (step === undefined) {
    // An older server names no step: a run that ended well made what it was sure to make.
    const isMade = status === "completed" && !change.unsure && change.blocked === undefined;
    return [{ ...change, standing: isMade ? "made" : "ahead" }];
  }
  const ran = ranStep(detail, { id: step, type });
  const { blocked: _, ...told } = change;
  switch (ran.state) {
    case "done": {
      const result = resultOf(detail, step);
      if ("empty" in result) return [];
      const corrected = correctedOn(detail, step);
      const value = corrected?.value ?? change.value ?? textIn(detail, step, "assignee");
      const { unsure: __, already, ...planned } = told;
      const sure = { ...planned, ...(already && corrected === null ? { already } : {}) };
      const standing = "isSaidDone" in result ? "saidDone" : "made";
      return [{ ...sure, ...(value === undefined ? {} : { value }), standing }];
    }
    case "cut":
      return [{ ...told, standing: "unknown" }];
    case "failed": {
      const failure = ran.failed?.failure;
      if (failure?.unsure === true) return [{ ...told, standing: "unknown" }];
      if (hasEnded(status)) return [{ ...change, standing: "unmade" }];
      return [{ ...change, standing: "ahead", ...(failure === undefined ? {} : { failure }) }];
    }
    default:
      if (status === "completed") return [];
      return [{ ...change, standing: hasEnded(status) ? "unmade" : "ahead" }];
  }
};

/** The item a step worked on, for one not known when the owner was asked. */
const touchedBy = (
  detail: WorkflowRunDetail,
  changes: ReadonlyArray<StoodChange>,
): Pick<AutomationInboxTarget, "name" | "title" | "url"> => {
  const steps = new Set(
    changes.flatMap(({ standing, step }) =>
      (standing === "made" || standing === "saidDone") && step ? [step] : [],
    ),
  );
  const found = detail.references.find(
    ({ kind, steps: by }) =>
      (kind === "issue" || kind === "pullRequest") && by.some((step) => steps.has(step)),
  );
  if (found !== undefined) {
    return {
      name: itemName(found),
      ...(found.title === "" ? {} : { title: found.title }),
      ...(found.url === null ? {} : { url: found.url }),
    };
  }
  const [filed] = [...steps].flatMap((step) => {
    const url = textIn(detail, step, "url");
    return url === undefined ? [] : [url];
  });
  return filed !== undefined && changes.some((change) => change.action === "create")
    ? { url: filed }
    : {};
};

/** Takes the changes corrected to be made on another item out of `target`, one target an item. */
const byItem = (target: StoodTarget, detail: WorkflowRunDetail): ReadonlyArray<StoodTarget> => {
  const elsewhere = new Map<string, Array<StoodChange>>();
  const kept: Array<StoodChange> = [];
  const itemAt = (url: string) => {
    const found = detail.references.find((each) => each.url === url);
    return found === undefined
      ? { name: url }
      : { name: itemName(found), ...(found.title === "" ? {} : { title: found.title }) };
  };
  for (const change of target.changes) {
    const isDone = change.standing === "made" || change.standing === "saidDone";
    const url =
      isDone && change.step !== undefined ? correctedOn(detail, change.step)?.item : undefined;
    if (url === undefined || url === target.url || itemAt(url).name === target.name) {
      kept.push(change);
    } else {
      elsewhere.set(url, [...(elsewhere.get(url) ?? []), change]);
    }
  }
  const { kind, service } = target;
  return [
    ...(kept.length === 0 ? [] : [{ ...target, changes: kept }]),
    ...[...elsewhere].map(([url, changes]) => ({
      kind,
      ...(service === undefined ? {} : { service }),
      ...itemAt(url),
      url,
      changes,
    })),
  ];
};

/** What an answer was to change, as the run left it; `detail` is null while it is not known. */
export const stoodTargets = (
  { targets }: Pick<AutomationInboxAhead, "targets">,
  detail: WorkflowRunDetail | null,
): ReadonlyArray<StoodTarget> =>
  targets.flatMap((target): ReadonlyArray<StoodTarget> => {
    if (detail === null) {
      return [
        { ...target, changes: target.changes.map((each) => ({ ...each, standing: "ahead" })) },
      ];
    }
    const type = target.kind === "pullRequest" ? "pullRequest" : "issue";
    const changes = target.changes.flatMap((change) => stoodChange(change, type, detail));
    return byItem({ ...target, changes }, detail).map((each) => ({
      ...each,
      ...(each.url === undefined ? touchedBy(detail, each.changes) : {}),
    }));
  });
