// A published version of an automation, run by the workflow engine: each step is journaled under
// its id, so a run that resumes after a restart walks the graph again on what was stored.
import {
  type AutomationDuration,
  type AutomationGraph,
  type AutomationId,
  type AutomationRule,
  AutomationRunInput,
  type AutomationStep,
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
  step,
  title,
  wait,
  workflow,
  type WorkflowDefinition,
} from "../workflows/workflow.ts";
import { ask } from "../workflows/workflowAgent.ts";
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
      case "unsupported":
        return Effect.die(new Error(`Step "${each.id}" needs a newer version of Yunoo.`));
    }
  };

  return workflow(
    workflowName(input.id),
    {
      version: input.version,
      payload: AutomationRunInput,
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
      yield* title(input.name);
      const results = new Map<string, Schema.Json>([["trigger", payload.trigger]]);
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
};
