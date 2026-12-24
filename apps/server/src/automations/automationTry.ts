// A try of a graph: what it reads is read, what it would write is held and shown, and nothing is
// written. It needs the tracker and the git host only, so it reaches neither the inbox nor the
// workflow engine.
import {
  type AutomationGraph,
  type AutomationIssueAction,
  type AutomationPullRequestAction,
  type AutomationStep,
  type AutomationTrigger,
  type AutomationTryResult,
  type AutomationTryStep,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { WorkflowForge } from "../workflows/WorkflowForge.ts";
import { addressOf, decide, filterMismatch, jsonOfDetail, resolve } from "./automationWorkflow.ts";

/** What each action does to its app: a try runs those that read and holds those that write. */
export const ISSUE_ACTIONS = {
  read: "reads",
  comment: "writes",
  setState: "writes",
  setPriority: "writes",
  replaceLabels: "writes",
  replaceAssignees: "writes",
  create: "writes",
} as const satisfies Record<AutomationIssueAction, "reads" | "writes">;

export const PULL_REQUEST_ACTIONS = {
  read: "reads",
  comment: "writes",
  label: "writes",
  merge: "writes",
} as const satisfies Record<AutomationPullRequestAction, "reads" | "writes">;

/** Whether a try reads, holds or cannot run the action, unknown to this version. */
const actionOf = (
  each: Extract<AutomationStep, { readonly type: "issue" | "pullRequest" }>,
): "reads" | "writes" | undefined => {
  const action = each.action ?? "";
  return each.type === "issue"
    ? Object.entries(ISSUE_ACTIONS).find(([name]) => name === action)?.[1]
    : Object.entries(PULL_REQUEST_ACTIONS).find(([name]) => name === action)?.[1];
};

/** What a step that writes would write, as its settings say it on this run. */
const heldText = (
  each: Extract<AutomationStep, { readonly type: "issue" | "pullRequest" }>,
  results: ReadonlyMap<string, Schema.Json>,
) => {
  if (each.type === "pullRequest") {
    if (each.action === "comment") return resolve(each.body, results);
    if (each.action === "label") return (each.labels ?? []).join(", ");
    return resolve(each.pullRequest, results);
  }
  switch (each.action) {
    case "comment":
      return resolve(each.body, results);
    case "create":
      return resolve(each.issueTitle, results);
    case "setState":
      return each.state ?? "";
    case "setPriority":
      return each.priority ?? "";
    case "replaceLabels":
      return (each.labels ?? []).join(", ");
    default:
      return resolve(each.assignee, results);
  }
};

const Fired = Schema.Record(Schema.String, Schema.Json);
const isFired = Schema.is(Fired);

interface Done {
  readonly shown: AutomationTryStep;
  readonly result: Schema.Json;
}

const tryStep = Effect.fnUntraced(function* (
  each: AutomationStep,
  results: ReadonlyMap<string, Schema.Json>,
): Effect.fn.Return<Done, string, WorkflowForge> {
  const step = each.id;
  switch (each.type) {
    case "condition": {
      const branch = yield* decide(each, results);
      return { shown: { step, outcome: "decided", branch }, result: branch };
    }
    case "wait":
      return { shown: { step, outcome: "skipped" }, result: null };
    case "workflow":
      // Its code can write anywhere: a try does not start it.
      return { shown: { step, outcome: "skipped" }, result: null };
    case "notify": {
      const text = resolve(each.message, results);
      return { shown: { step, outcome: "held", text }, result: { text } };
    }
    case "approval":
      // Nobody is asked: the try goes on as if the owner approved.
      return {
        shown: { step, outcome: "held", branch: "yes", text: resolve(each.question, results) },
        result: { approved: true, answered: false, heads: {} },
      };
    case "issue":
    case "pullRequest": {
      const does = actionOf(each);
      if (does === undefined) {
        return yield* Effect.fail(`"${each.action ?? ""}" needs a newer version of Yunoo.`);
      }
      if (does === "writes") {
        return { shown: { step, outcome: "held", text: heldText(each, results) }, result: null };
      }
      const forge = yield* WorkflowForge;
      const address = addressOf(each, results);
      const detail = yield* Effect.mapError(
        each.type === "issue"
          ? Effect.map(forge.issues.read(address), jsonOfDetail)
          : Effect.map(forge.pullRequests.read(address), jsonOfDetail),
        (error) => error.reason,
      );
      const title = isFired(detail) ? detail["title"] : undefined;
      return {
        shown: { step, outcome: "read", ...(typeof title === "string" ? { text: title } : {}) },
        result: detail,
      };
    }
    case "unsupported":
      return yield* Effect.fail("This step needs a newer version of Yunoo.");
  }
});

/**
 * What the trigger gives a try: what started the last run, or else the newest item its project has
 * that it would start on. Nothing for a trigger with no item.
 */
export const triedOn = Effect.fnUntraced(function* (
  trigger: AutomationTrigger | null,
  last: typeof Fired.Type | null,
) {
  if (last !== null) return last;
  const forge = yield* WorkflowForge;
  // An issue that changes is tried only on one that already is what it waits for, in its team:
  // never on the newest issue of a tracker shared with other work.
  const to = trigger?.type === "issueChanged" ? (trigger.to ?? "") : "";
  const items =
    trigger?.type === "issueChanged"
      ? (yield* forge.issues.list({
          project: trigger.project ?? "",
          state: "all",
          sort: "updated",
          limit: 20,
          ...(trigger.change === "label"
            ? { labels: [to] }
            : trigger.change === "assignee"
              ? { assignee: to }
              : { stateName: to }),
        })).filter(
          (issue) =>
            to !== "" &&
            (trigger.team === undefined || issue.scope === trigger.team) &&
            (trigger.change === "label"
              ? issue.labels.some((label) => label.name.toLowerCase() === to.toLowerCase())
              : trigger.change === "assignee"
                ? issue.assignees.some((each) => each.login.toLowerCase() === to.toLowerCase())
                : issue.state.name.toLowerCase() === to.toLowerCase()),
        )
      : trigger?.type === "issueOpened"
        ? yield* forge.issues.list({ project: trigger.project ?? "", sort: "created", limit: 20 })
        : trigger?.type === "pullRequestOpened"
          ? yield* forge.pullRequests.list({
              project: trigger.project ?? "",
              sort: "created",
              limit: 20,
            })
          : [];
  for (const item of items) {
    const fired = jsonOfDetail(item);
    if (trigger !== null && isFired(fired) && filterMismatch(trigger, fired) === null) return fired;
  }
  return null;
});

const nameOf = (item: typeof Fired.Type) => {
  const key = item["displayKey"];
  if (typeof key === "string") return key;
  const repository = item["repository"];
  const number = item["number"];
  return typeof repository === "string" && typeof number === "number"
    ? `${repository}#${number}`
    : null;
};

/** Walks `graph` from its trigger on `fired`, as a run would, writing nothing. */
export const tryGraph = Effect.fnUntraced(function* (
  graph: AutomationGraph,
  fired: typeof Fired.Type | null,
) {
  const steps = new Map(graph.steps.map((each) => [each.id, each] as const));
  const next = (from: string, branch?: "yes" | "no") =>
    graph.links.find((link) => link.from === from && link.branch === branch)?.to;
  const title = fired === null ? undefined : fired["title"];
  const shown: Array<AutomationTryStep> = [
    {
      step: "trigger",
      outcome: "read",
      ...(typeof title === "string" ? { text: title } : {}),
    },
  ];
  const results = new Map<string, Schema.Json>([["trigger", fired ?? {}]]);
  const seen = new Set<string>();
  for (let at = next("trigger"); at !== undefined && !seen.has(at);) {
    seen.add(at);
    const each = steps.get(at);
    if (each === undefined) break;
    const done = yield* tryStep(each, results).pipe(Effect.result);
    if (done._tag === "Failure") {
      shown.push({ step: each.id, outcome: "failed", text: done.failure });
      break;
    }
    shown.push(done.success.shown);
    results.set(each.id, done.success.result);
    const branch = done.success.shown.branch;
    at = next(each.id, branch === "yes" || branch === "no" ? branch : undefined);
  }
  return { on: fired === null ? null : nameOf(fired), steps: shown } satisfies AutomationTryResult;
});
