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
      const value = change.value ?? textIn(detail, step, "assignee");
      const { unsure: __, ...sure } = told;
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
    if (changes.length === 0) return [];
    return [
      { ...target, ...(target.url === undefined ? touchedBy(detail, changes) : {}), changes },
    ];
  });
