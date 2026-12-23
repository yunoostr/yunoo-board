// A published version of an automation, run by the workflow engine: each step is journaled under
// its id, so a run that resumes after a restart walks the graph again on what was stored.
import {
  type AutomationDuration,
  type AutomationGraph,
  type AutomationId,
  type AutomationRule,
  AutomationRunInput,
  type AutomationStep,
  type AutomationTrigger,
  type AutomationValue,
  type AutomationWhileRunning,
  isAutomationReferencePart,
  isAutomationTextPart,
  whileRunningOf,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  invoke,
  type InRun,
  skip,
  step,
  title,
  wait,
  workflow,
  type WorkflowDefinition,
} from "../workflows/workflow.ts";
import { issuesOpened, pullRequestsOpened } from "../workflows/triggers.ts";
import { ask } from "../workflows/workflowAgent.ts";
import { WorkflowForge } from "../workflows/WorkflowForge.ts";
import type { AutomationInbox } from "./AutomationInbox.ts";
import { workflowName } from "./Automations.ts";

const durationOf = (duration: AutomationDuration): Duration.Duration =>
  duration.unit === "days"
    ? Duration.days(duration.amount)
    : duration.unit === "hours"
      ? Duration.hours(duration.amount)
      : Duration.minutes(duration.amount);

const lookup = (value: Schema.Json | undefined, path: ReadonlyArray<string>) => {
  let at = value;
  for (const key of path) {
    if (typeof at !== "object" || at === null) return undefined;
    at = Object.entries(at).find(([name]) => name === key)?.[1];
  }
  return at;
};

const textOf = (value: Schema.Json | undefined): string =>
  value === undefined || value === null
    ? ""
    : typeof value === "string"
      ? value
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);

/** A setting as text, with what earlier steps produced put in. */
const resolve = (value: AutomationValue | undefined, results: ReadonlyMap<string, Schema.Json>) =>
  (value ?? [])
    .map((part) =>
      isAutomationReferencePart(part)
        ? textOf(lookup(results.get(part.ref.step), part.ref.path))
        : isAutomationTextPart(part)
          ? part.text
          : "",
    )
    .join("");

const numberOf = (text: string, side: string) => {
  const number = Number(text.trim().replace(",", "."));
  return text.trim() !== "" && Number.isFinite(number)
    ? Effect.succeed(number)
    : Effect.fail(
        `The rule compares numbers, but its ${side} side is "${text}", which is not one.`,
      );
};

const holds = Effect.fnUntraced(function* (
  left: string,
  rule: AutomationRule,
  right: string,
): Effect.fn.Return<boolean, string> {
  switch (rule.operator) {
    case "equals":
      return left.trim() === right.trim();
    case "notEquals":
      return left.trim() !== right.trim();
    case "contains":
      return left.toLowerCase().includes(right.toLowerCase());
    case "isEmpty":
      return left.trim() === "";
    case "isNotEmpty":
      return left.trim() !== "";
    case "greaterThan":
      return (yield* numberOf(left, "left")) > (yield* numberOf(right, "right"));
    case "lessThan":
      return (yield* numberOf(left, "left")) < (yield* numberOf(right, "right"));
    default:
      return yield* Effect.fail("A rule has no comparison.");
  }
});

/** `yes` when the rules hold, as many as `match` asks. */
const decide = Effect.fnUntraced(function* (
  condition: Extract<AutomationStep, { readonly type: "condition" }>,
  results: ReadonlyMap<string, Schema.Json>,
) {
  const held: Array<boolean> = [];
  for (const rule of condition.rules) {
    held.push(yield* holds(resolve(rule.left, results), rule, resolve(rule.right, results)));
  }
  const yes = condition.match === "any" ? held.some(Boolean) : held.every(Boolean);
  return yes ? ("yes" as const) : ("no" as const);
});

const jsonOf = Schema.decodeUnknownOption(Schema.Json);
const parsed = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

const isRunInput = Schema.is(AutomationRunInput);

/** Why an item the tracker gave is not one the trigger asked for, or null when it is. */
const filterMismatch = (
  trigger: AutomationTrigger,
  fired: Readonly<Record<string, Schema.Json>>,
): string | null => {
  if (trigger.type !== "issueOpened" && trigger.type !== "pullRequestOpened") return null;
  const labels = new Set(
    (Array.isArray(fired.labels) ? fired.labels : []).map((label) =>
      textOf(lookup(label, ["name"])),
    ),
  );
  const missing = (trigger.labels ?? []).filter((label) => !labels.has(label));
  if (missing.length > 0) return `It does not carry the label ${missing.join(", ")}.`;
  const author = textOf(lookup(fired.author, ["login"]));
  if (trigger.author !== undefined && trigger.author !== author) {
    return `It was opened by ${author === "" ? "someone else" : author}, not ${trigger.author}.`;
  }
  if (trigger.type === "pullRequestOpened") return null;
  const team = textOf(fired.scope);
  if (trigger.team !== undefined && trigger.team !== team) {
    return `It belongs to ${team}, not ${trigger.team}.`;
  }
  const state = textOf(lookup(fired.state, ["name"]));
  if (trigger.state !== undefined && trigger.state !== state) {
    return `It is in ${state}, not ${trigger.state}.`;
  }
  return null;
};

const jsonOfDetail = (detail: unknown) => Option.getOrNull(jsonOf(detail));

const issueAction = Effect.fnUntraced(function* (
  each: Extract<AutomationStep, { readonly type: "issue" }>,
  results: ReadonlyMap<string, Schema.Json>,
) {
  const forge = yield* WorkflowForge;
  const project = each.project ?? "";
  const address = { project, url: resolve(each.issue, results).trim() };
  switch (each.action) {
    case "read":
      return jsonOfDetail(yield* forge.issues.read(address));
    case "comment": {
      const body = resolve(each.body, results);
      // A step tried again after a cut may have posted before: the same words by this account
      // are that comment, not one to post twice.
      const detail = yield* forge.issues.read(address);
      const posted = detail.comments.some(
        (comment) => comment.body.trim() === body.trim() && comment.author?.login === detail.viewer,
      );
      if (!posted) yield* forge.issues.comment(address, body);
      return { commented: true };
    }
    case "setState": {
      const state = each.state ?? "";
      const detail = yield* forge.issues.read(address);
      if (!detail.states.some((known) => known.name === state)) {
        return yield* Effect.fail(
          `The state "${state}" no longer exists for ${detail.displayKey}. Its states are ${detail.states.map((known) => known.name).join(", ")}.`,
        );
      }
      yield* forge.issues.setState(address, state);
      return { state };
    }
    case "setPriority":
      if (
        each.priority === "none" ||
        each.priority === "urgent" ||
        each.priority === "high" ||
        each.priority === "medium" ||
        each.priority === "low"
      ) {
        yield* forge.issues.update(address, { priority: each.priority });
      }
      return { priority: each.priority ?? null };
    case "setLabels":
      yield* forge.issues.update(address, { labels: each.labels ?? [] });
      return { labels: [...(each.labels ?? [])] };
    case "assign": {
      const assignee = resolve(each.assignee, results).trim();
      yield* forge.issues.update(address, { assignees: [assignee] });
      return { assignee };
    }
    case "create": {
      const body = resolve(each.body, results);
      const created = yield* forge.issues.create({
        project,
        title: resolve(each.issueTitle, results),
        ...(body.trim() === "" ? {} : { body }),
      });
      return jsonOfDetail(created);
    }
    default:
      return yield* Effect.fail(`"${each.action ?? ""}" needs a newer version of Yunoo.`);
  }
});

const pullRequestAction = Effect.fnUntraced(function* (
  each: Extract<AutomationStep, { readonly type: "pullRequest" }>,
  results: ReadonlyMap<string, Schema.Json>,
) {
  const forge = yield* WorkflowForge;
  const address = { project: each.project ?? "", url: resolve(each.pullRequest, results).trim() };
  switch (each.action) {
    case "read":
      return jsonOfDetail(yield* forge.pullRequests.read(address));
    case "comment":
      yield* forge.pullRequests.comment(address, resolve(each.body, results));
      return { commented: true };
    case "label":
      yield* forge.pullRequests.label(address, each.labels ?? []);
      return { labels: [...(each.labels ?? [])] };
    case "merge": {
      const method = each.mergeMethod;
      yield* forge.pullRequests.act(
        address,
        "merge",
        method === "merge" || method === "squash" || method === "rebase"
          ? { mergeMethod: method }
          : undefined,
      );
      return { merged: true };
    }
    default:
      return yield* Effect.fail(`"${each.action ?? ""}" needs a newer version of Yunoo.`);
  }
});

interface Outcome {
  readonly result: Schema.Json;
  readonly branch?: "yes" | "no";
}

/**
 * The definition of one version. `workflowOf` finds a TypeScript workflow the graph starts, among
 * those loaded now.
 */
export const automationDefinition = (input: {
  readonly id: AutomationId;
  readonly name: string;
  readonly version: number;
  /** The version new runs take: only it listens for events. */
  readonly latest: boolean;
  readonly enabled: boolean;
  readonly graph: AutomationGraph;
  readonly inbox: AutomationInbox["Service"];
  readonly workflowOf: (name: string) => WorkflowDefinition | undefined;
}): WorkflowDefinition => {
  const { graph, inbox } = input;
  const steps = new Map(graph.steps.map((each) => [each.id, each] as const));
  const next = (from: string, branch?: "yes" | "no") =>
    graph.links.find((link) => link.from === from && link.branch === branch)?.to;
  const whileRunning: AutomationWhileRunning = whileRunningOf(graph);

  const run = (
    each: AutomationStep,
    results: ReadonlyMap<string, Schema.Json>,
    runId: string,
  ): Effect.Effect<Outcome, never, InRun> => {
    switch (each.type) {
      case "condition":
        return step(
          each.id,
          { returns: Schema.Literals(["yes", "no"]) },
          Effect.suspend(() => decide(each, results)),
        ).pipe(Effect.map((answer) => ({ result: answer, branch: answer })));
      case "wait":
        // The engine starts its timers over when it starts again, so the time to wake is kept
        // apart and the automations' sweep ends the wait once it is past, restarts or not.
        return Effect.gen(function* () {
          yield* step(
            `${each.id}/until`,
            { returns: Schema.String },
            Effect.flatMap(DateTime.now, (now) =>
              inbox.wakeAt(
                runId,
                each.id,
                DateTime.formatIso(
                  DateTime.addDuration(
                    now,
                    durationOf(each.duration ?? { amount: 1, unit: "minutes" }),
                  ),
                ),
              ),
            ),
          );
          yield* wait(each.id, { returns: Schema.Null });
          return { result: null };
        });
      case "notify": {
        const text = resolve(each.message, results);
        return step(
          each.id,
          { returns: Schema.Struct({ text: Schema.String }) },
          inbox
            .put({ automationId: input.id, runId, step: each.id, entry: { kind: "message", text } })
            .pipe(Effect.as({ text })),
        ).pipe(Effect.map((result) => ({ result })));
      }
      case "approval":
        return Effect.gen(function* () {
          const question = resolve(each.question, results);
          yield* step(
            `${each.id}/open`,
            { returns: Schema.Null },
            Effect.gen(function* () {
              const deadline =
                each.timeout === undefined
                  ? null
                  : DateTime.formatIso(
                      DateTime.addDuration(yield* DateTime.now, durationOf(each.timeout)),
                    );
              yield* inbox.put({
                automationId: input.id,
                runId,
                step: each.id,
                entry: {
                  kind: "approval",
                  question,
                  approveLabel: each.approveLabel ?? "",
                  refuseLabel: each.refuseLabel ?? "",
                  deadline,
                },
              });
              return null;
            }),
          );
          // Its deadline is in the inbox item: the sweep withdraws the question once it is past.
          const answer = yield* ask(each.id, { title: question, choices: ["approve", "refuse"] });
          const approved = Option.isSome(answer)
            ? answer.value.choice === "approve"
            : each.onTimeout === "approve";
          const outcome = Option.isNone(answer) ? "expired" : approved ? "approved" : "refused";
          yield* step(
            `${each.id}/close`,
            { returns: Schema.Null },
            inbox.close(runId, each.id, outcome).pipe(Effect.as(null)),
          );
          return {
            result: { approved, answered: Option.isSome(answer) },
            branch: approved ? ("yes" as const) : ("no" as const),
          };
        });
      case "workflow": {
        const name = each.workflow ?? "";
        const definition = input.workflowOf(name);
        if (definition === undefined) {
          return step(
            each.id,
            { returns: Schema.Null },
            Effect.fail(
              `No workflow "${name}" runs on this server. Turn Workflows on in Labs, or add its file.`,
            ),
          ).pipe(Effect.as({ result: null }));
        }
        const text = resolve(each.payload, results);
        // Text that reads as JSON is given as such, so a workflow gets the object it expects.
        const payload = Option.getOrElse(parsed(text), () => (text === "" ? {} : text));
        // Its own payload schema checks what it is given, as for any start.
        return invoke(each.id, definition as WorkflowDefinition<Schema.Json>, payload).pipe(
          Effect.map((ended) => ({
            result:
              ended.outcome === "completed"
                ? { outcome: ended.outcome, value: Option.getOrNull(jsonOf(ended.value ?? null)) }
                : { outcome: ended.outcome, reason: ended.reason },
          })),
        );
      }
      case "issue":
        return step(
          each.id,
          { returns: Schema.Json },
          Effect.suspend(() => issueAction(each, results)),
        ).pipe(Effect.map((result) => ({ result })));
      case "pullRequest":
        return step(
          each.id,
          { returns: Schema.Json },
          Effect.suspend(() => pullRequestAction(each, results)),
        ).pipe(Effect.map((result) => ({ result })));
      case "unsupported":
        return Effect.die(new Error(`Step "${each.id}" needs a newer version of Yunoo.`));
    }
  };

  const trigger = graph.trigger;
  // An event starts runs only on the version new runs take, and only while the automation is on.
  const starts =
    !input.latest || !input.enabled || trigger === null
      ? []
      : trigger.type === "issueOpened" && trigger.project !== undefined
        ? [
            issuesOpened({
              project: trigger.project,
              ...(trigger.labels === undefined ? {} : { labels: trigger.labels }),
            }),
          ]
        : trigger.type === "pullRequestOpened" && trigger.project !== undefined
          ? [pullRequestsOpened({ project: trigger.project })]
          : [];

  const definition = workflow(
    workflowName(input.id),
    {
      version: input.version,
      // A run started by hand or at a time gives its trigger; one started by an issue or a pull
      // request is that item.
      payload: Schema.Union([AutomationRunInput, Schema.Record(Schema.String, Schema.Json)]),
      ...(whileRunning === "parallel" ? {} : { concurrency: 1 }),
      // An approval nobody can answer any more leaves the inbox's "For you".
      onEnd: (_payload, end) =>
        inbox
          .closeRun(end.id)
          .pipe(
            Effect.catch((error) =>
              Effect.logWarning("An ended run's requests were not closed", error),
            ),
          ),
    },
    Effect.fn(function* (payload, current) {
      const fired = isRunInput(payload) ? payload.trigger : payload;
      const mismatch = trigger === null ? null : filterMismatch(trigger, fired);
      if (mismatch !== null) return yield* skip(mismatch);
      yield* title(input.name);
      const results = new Map<string, Schema.Json>([["trigger", fired]]);
      let at = next("trigger");
      while (at !== undefined) {
        const each = steps.get(at);
        if (each === undefined) break;
        const outcome = yield* run(each, results, current.id);
        results.set(each.id, outcome.result);
        at = next(each.id, outcome.branch);
      }
    }),
  );
  // Added past `workflow`, which types a trigger by the payload it gives: these give an item,
  // which the payload reads as a record.
  return { ...definition, triggers: starts };
};
