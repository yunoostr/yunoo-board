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
export const filterMismatch = (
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

/** What a step that writes to a tracker knows of its run. */
interface Writing {
  readonly results: ReadonlyMap<string, Schema.Json>;
  /** When the step first began: what it finds written since, by its account, it wrote. */
  readonly startedAt: string;
  readonly automationId: AutomationId;
  readonly runId: string;
  readonly inbox: AutomationInbox["Service"];
}

/** Written by this account since the step began, with these words: the step wrote it already. */
const wroteAlready = (
  written: {
    readonly body: string;
    readonly createdAt: string;
    readonly login: string | undefined;
  },
  body: string,
  viewer: string | null | undefined,
  startedAt: string,
) =>
  viewer !== null &&
  viewer !== undefined &&
  written.login === viewer &&
  written.createdAt >= startedAt &&
  written.body.trim() === body.trim();

const issueAction = Effect.fnUntraced(function* (
  each: Extract<AutomationStep, { readonly type: "issue" }>,
  writing: Writing,
) {
  const { results, startedAt } = writing;
  const forge = yield* WorkflowForge;
  const project = each.project ?? "";
  const address = { project, url: resolve(each.issue, results).trim() };
  switch (each.action) {
    case "read":
      return jsonOfDetail(yield* forge.issues.read(address));
    case "comment": {
      const body = resolve(each.body, results);
      // Tried again after a cut, the step may have posted already.
      const detail = yield* forge.issues.read(address);
      const posted = detail.comments.some((comment) =>
        wroteAlready(
          { body: comment.body, createdAt: comment.createdAt, login: comment.author?.login },
          body,
          detail.viewer,
          startedAt,
        ),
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
    case "replaceLabels":
      yield* forge.issues.update(address, { labels: each.labels ?? [] });
      return { labels: [...(each.labels ?? [])] };
    case "replaceAssignees": {
      const assignee = resolve(each.assignee, results).trim();
      yield* forge.issues.update(address, { assignees: [assignee] });
      return { assignee };
    }
    case "create": {
      const body = resolve(each.body, results);
      const issueTitle = resolve(each.issueTitle, results);
      // Tried again after a cut, the step may have created it already: the same title, by this
      // account, since the step began.
      let made: { readonly url: string } | undefined;
      for (const recent of yield* forge.issues.list({
        project,
        state: "all",
        sort: "created",
        limit: 20,
      })) {
        if (recent.title !== issueTitle || recent.createdAt < startedAt) continue;
        const detail = yield* forge.issues.read(recent);
        if (detail.viewer !== null && detail.author?.login === detail.viewer) {
          made = recent;
          break;
        }
      }
      made ??= yield* forge.issues.create({
        project,
        title: issueTitle,
        ...(body.trim() === "" ? {} : { body }),
      });
      // What a run creates starts no automation, this one or another.
      yield* writing.inbox.created({
        url: made.url,
        automationId: writing.automationId,
        runId: writing.runId,
      });
      return jsonOfDetail(made);
    }
    default:
      return yield* Effect.fail(`"${each.action ?? ""}" needs a newer version of Yunoo.`);
  }
});

/** The commit the latest approval of this run showed for a merge step, if one did. */
const approvedHead = (results: ReadonlyMap<string, Schema.Json>, mergeStep: string) => {
  let head: string | undefined;
  for (const result of results.values()) {
    const pinned = lookup(result, ["heads", mergeStep]);
    if (typeof pinned === "string") head = pinned;
  }
  return head;
};

const sameCommit = (left: string, right: string) =>
  left.toLowerCase().startsWith(right.toLowerCase()) ||
  right.toLowerCase().startsWith(left.toLowerCase());

const pullRequestAction = Effect.fnUntraced(function* (
  each: Extract<AutomationStep, { readonly type: "pullRequest" }>,
  writing: Writing,
) {
  const { results, startedAt } = writing;
  const forge = yield* WorkflowForge;
  const address = { project: each.project ?? "", url: resolve(each.pullRequest, results).trim() };
  switch (each.action) {
    case "read":
      return jsonOfDetail(yield* forge.pullRequests.read(address));
    case "comment": {
      const body = resolve(each.body, results);
      // Tried again after a cut, the step may have posted already.
      const detail = yield* forge.pullRequests.comments(address);
      const posted = detail.comments.some((comment) =>
        wroteAlready(
          { body: comment.body, createdAt: comment.createdAt, login: comment.author?.login },
          body,
          detail.viewer,
          startedAt,
        ),
      );
      if (!posted) yield* forge.pullRequests.comment(address, body);
      return { commented: true };
    }
    case "label":
      yield* forge.pullRequests.label(address, each.labels ?? []);
      return { labels: [...(each.labels ?? [])] };
    case "merge": {
      // Only the commit the owner approved: a push since asks them again.
      const expected = approvedHead(results, each.id);
      if (expected === undefined) {
        return yield* Effect.fail(
          "No approval before this step showed which commit to merge, so nothing was merged.",
        );
      }
      const detail = yield* forge.pullRequests.read(address);
      if (detail.headSha !== undefined && !sameCommit(detail.headSha, expected)) {
        return yield* Effect.fail(
          `New commits reached ${detail.url} after it was approved at ${expected.slice(0, 7)}, so nothing was merged.`,
        );
      }
      const method = each.mergeMethod;
      yield* forge.pullRequests.act(address, "merge", {
        expectedHeadSha: expected,
        ...(method === "merge" || method === "squash" || method === "rebase"
          ? { mergeMethod: method }
          : {}),
      });
      return { merged: true, headSha: expected };
    }
    default:
      return yield* Effect.fail(`"${each.action ?? ""}" needs a newer version of Yunoo.`);
  }
});

const PinnedMerge = Schema.Struct({
  step: Schema.String,
  url: Schema.String,
  name: Schema.String,
  headSha: Schema.String,
});

/** Whether every step `value` reads from has run. */
const isReady = (value: AutomationValue | undefined, results: ReadonlyMap<string, Schema.Json>) =>
  (value ?? []).every((part) => !isAutomationReferencePart(part) || results.has(part.ref.step));

/** The head of each pull request these merges would merge, those that can be read now. */
const pinMerges = Effect.fnUntraced(function* (
  merges: ReadonlyArray<Extract<AutomationStep, { readonly type: "pullRequest" }>>,
  results: ReadonlyMap<string, Schema.Json>,
) {
  const forge = yield* WorkflowForge;
  const pins: Array<typeof PinnedMerge.Type> = [];
  for (const merge of merges) {
    // A pull request named by a step after the approval is not known yet: that merge refuses.
    if (!isReady(merge.pullRequest, results)) continue;
    const detail = yield* forge.pullRequests.read({
      project: merge.project ?? "",
      url: resolve(merge.pullRequest, results).trim(),
    });
    if (detail.headSha === undefined) continue;
    pins.push({
      step: merge.id,
      url: detail.url,
      name: `${detail.repository}#${detail.number}`,
      headSha: detail.headSha,
    });
  }
  return pins;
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
  /** The merge steps a path from `from` reaches. */
  const mergesAfter = (from: string) => {
    const reached = new Set<string>();
    const queue = [from];
    for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
      for (const link of graph.links) {
        if (link.from !== at || reached.has(link.to)) continue;
        reached.add(link.to);
        queue.push(link.to);
      }
    }
    return graph.steps.filter(
      (each): each is Extract<AutomationStep, { readonly type: "pullRequest" }> =>
        each.type === "pullRequest" && each.action === "merge" && reached.has(each.id),
    );
  };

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
          // The merges it lets happen, each at the commit the owner sees: only that one merges.
          const pins = yield* step(
            `${each.id}/pins`,
            { returns: Schema.Array(PinnedMerge) },
            Effect.suspend(() => pinMerges(mergesAfter(each.id), results)),
          );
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
                  ...(pins.length === 0
                    ? {}
                    : { merges: pins.map(({ url, name, headSha }) => ({ url, name, headSha })) }),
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
            result: {
              approved,
              answered: Option.isSome(answer),
              heads: Object.fromEntries(pins.map((pin) => [pin.step, pin.headSha])),
            },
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
      case "pullRequest":
        return Effect.gen(function* () {
          // Kept before the step writes, so a step tried again knows what it wrote itself.
          const startedAt = yield* step(
            `${each.id}/start`,
            { returns: Schema.String },
            Effect.map(DateTime.now, DateTime.formatIso),
          );
          const writing = { results, startedAt, automationId: input.id, runId, inbox };
          const result = yield* step(
            each.id,
            { returns: Schema.Json },
            Effect.suspend(() =>
              each.type === "issue" ? issueAction(each, writing) : pullRequestAction(each, writing),
            ),
          );
          return { result };
        });
      case "unsupported":
        return Effect.die(new Error(`Step "${each.id}" needs a newer version of Yunoo.`));
    }
  };

  const trigger = graph.trigger;
  return workflow(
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
};
