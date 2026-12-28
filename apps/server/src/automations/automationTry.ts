// A try of a graph: what it reads is read, what it would write is held and shown, and nothing is
// written. It needs the tracker and the git host only, so it reaches neither the inbox nor the
// workflow engine.
import {
  AUTOMATION_TRIGGER_ID,
  automationUsedValues,
  isAutomationReferencePart,
  type AutomationGraph,
  type AutomationIssueAction,
  type AutomationPullRequestAction,
  type AutomationStep,
  type AutomationTrigger,
  type AutomationTryItem,
  type AutomationTryResult,
  type AutomationTryStep,
  type AutomationValue,
  type PullRequestDetail,
  type WorkflowStepFailure,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { sourceControlDefinitions } from "../sourceControl/sourceControlDefinitions.ts";
import {
  type ForgeSource,
  Issue,
  PullRequest,
  WorkflowForge,
  WorkflowForgeError,
} from "../workflows/WorkflowForge.ts";
import {
  addressOf,
  decide,
  filterMismatch,
  itemOf,
  jsonOfDetail,
  lookup,
  nameOf,
  resolve,
  textOf,
  writesNothing,
} from "./automationValues.ts";
import { causeOf } from "./stepFailures.ts";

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

/** Whether a step can change something outside Yunoo: a workflow's code can write anywhere. */
export const writesOutside = (each: AutomationStep) =>
  each.type === "workflow" ||
  ((each.type === "issue" || each.type === "pullRequest") && actionOf(each) === "writes");

/** Whether this version cannot do the step at all, whatever it uses. */
const isBeyond = (each: AutomationStep) =>
  each.type === "unsupported" ||
  ((each.type === "issue" || each.type === "pullRequest") && actionOf(each) === undefined);

/** What a step that writes would write, as its settings say it on this run. */
export const heldText = (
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
  /** What it gives is known on a run only: a try starts nothing and writes nothing. */
  readonly isGuess?: true;
}

/** Why a step could not be tried, in the server's words and as the app says it. */
export interface TryFailure {
  readonly reason: string;
  readonly failure: WorkflowStepFailure;
}

const notDone = (error: WorkflowForgeError): TryFailure => ({
  reason: error.reason,
  failure: causeOf(error),
});

/** What a step would write on, as people name it; by its address alone when it cannot be read. */
const writtenOn = Effect.fnUntraced(function* (
  each: Extract<AutomationStep, { readonly type: "issue" | "pullRequest" }>,
  results: ReadonlyMap<string, Schema.Json>,
  fired: typeof Fired.Type | null,
) {
  const address = addressOf(each, results);
  if (each.action === "create" || address.url === "") return null;
  if (fired !== null && fired["url"] === address.url) return itemOf(fired);
  const forge = yield* WorkflowForge;
  const detail = yield* (
    each.type === "issue"
      ? Effect.map(forge.issues.read(address), jsonOfDetail)
      : Effect.map(forge.pullRequests.read(address), jsonOfDetail)
  ).pipe(Effect.orElseSucceed(() => null));
  return (
    (isFired(detail) ? itemOf(detail) : null) ?? { name: address.url, url: address.url, title: "" }
  );
});

/** What a step does without writing. `named` says what it would write on, as people name it. */
export const tryStep = Effect.fnUntraced(function* (
  each: AutomationStep,
  results: ReadonlyMap<string, Schema.Json>,
  answered: Schema.Json | undefined,
  named: (
    each: Extract<AutomationStep, { readonly type: "issue" | "pullRequest" }>,
    results: ReadonlyMap<string, Schema.Json>,
  ) => Effect.Effect<AutomationTryItem | null, never, WorkflowForge>,
): Effect.fn.Return<Done, TryFailure, WorkflowForge> {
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
      return { shown: { step, outcome: "skipped" }, result: null, isGuess: true };
    case "bot":
      // It writes wherever its apps reach: a try never launches it, and shows the brief it would
      // get, its infos in place.
      return {
        shown: {
          step,
          outcome: "skipped",
          text: resolve(each.brief, results),
          ...(answered === undefined ? {} : { lastAnswers: true }),
        },
        result: answered ?? null,
        isGuess: true,
      };
    case "prompt":
      // It would write in a thread and put its agent to work.
      return {
        shown: { step, outcome: "held", text: each.prompt ?? "" },
        result: null,
        isGuess: true,
      };
    case "notify": {
      const text = resolve(each.message, results);
      return { shown: { step, outcome: "held", text }, result: { text } };
    }
    case "approval":
      // Nobody is asked: the try goes on as if the owner approved.
      return {
        shown: { step, outcome: "held", branch: "yes", text: resolve(each.question, results) },
        result: { approved: true },
        isGuess: true,
      };
    case "issue":
    case "pullRequest": {
      const does = actionOf(each);
      if (does === undefined) {
        return yield* Effect.fail({
          reason: `"${each.action ?? ""}" needs a newer version of Yunoo.`,
          failure: { code: "unsupported" },
        });
      }
      if (does === "writes") {
        const on = yield* named(each, results);
        const shown = {
          step,
          outcome: "held" as const,
          text: heldText(each, results),
          ...(each.type === "issue" && each.action === "create"
            ? { body: resolve(each.body, results) }
            : {}),
          ...(on === null ? {} : { on }),
        };
        return writesNothing(each, results)
          ? { shown, result: { empty: true } }
          : { shown, result: null, isGuess: true };
      }
      const address = addressOf(each, results);
      if (address.url === "") {
        return yield* Effect.fail(
          notDone(new WorkflowForgeError({ reason: "It has no address to read." })),
        );
      }
      const forge = yield* WorkflowForge;
      const detail = yield* Effect.mapError(
        each.type === "issue"
          ? Effect.map(forge.issues.read(address), jsonOfDetail)
          : Effect.map(forge.pullRequests.read(address), jsonOfDetail),
        notDone,
      );
      const title = isFired(detail) ? detail["title"] : undefined;
      return {
        shown: { step, outcome: "read", ...(typeof title === "string" ? { text: title } : {}) },
        result: detail,
      };
    }
    case "unsupported":
      return yield* Effect.fail({
        reason: "This step needs a newer version of Yunoo.",
        failure: { code: "unsupported" },
      });
  }
});

/** The infos a step uses, each with what it gives so far. */
const infosOf = (each: AutomationStep, results: ReadonlyMap<string, Schema.Json>) =>
  automationUsedValues(each)
    .flatMap((value) => value ?? [])
    .filter(isAutomationReferencePart)
    .map(({ ref }) => ({ ...ref, value: lookup(results.get(ref.step), ref.path) }));

/** Whether a value names the same as `to`, as a tracker reads a label, a login or a state. */
const sameName = (value: Schema.Json | undefined, to: string) =>
  typeof value === "string" && value.trim().toLowerCase() === to.trim().toLowerCase();

/**
 * Whether the trigger would start on this item: a new one it would take, or an issue that already
 * is what a change waits for, in its team. A trigger with no item suits none.
 */
export const suits = (trigger: AutomationTrigger | null, fired: typeof Fired.Type): boolean => {
  if (trigger === null) return false;
  switch (trigger.type) {
    case "issueOpened":
      return typeof fired["displayKey"] === "string" && filterMismatch(trigger, fired) === null;
    case "pullRequestOpened":
      return typeof fired["number"] === "number" && filterMismatch(trigger, fired) === null;
    case "issueChanged": {
      const to = trigger.to ?? "";
      if (to === "" || typeof fired["displayKey"] !== "string") return false;
      if (trigger.team !== undefined && !sameName(fired["scope"], trigger.team)) return false;
      const carried =
        trigger.change === "label"
          ? lookup(fired, ["labels", "name"])
          : trigger.change === "assignee"
            ? lookup(fired, ["assignees", "login"])
            : lookup(fired, ["state", "name"]);
      return Array.isArray(carried)
        ? carried.some((value) => sameName(value, to))
        : sameName(carried, to);
    }
    default:
      return false;
  }
};

const asIssue = Schema.decodeUnknownOption(Issue);
// Only a listing says whether the viewer's review is asked for: a read has no such field.
const asPullRequest = Schema.decodeUnknownOption(
  Schema.Struct({
    ...PullRequest.fields,
    viewerReviewRequested: Schema.optional(PullRequest.fields.viewerReviewRequested),
  }),
);

/** An item as a trigger gives it: the listing's fields, not a read's whole conversation. */
const firedOf = (item: object, kind: "issue" | "pullRequest") => {
  const fired =
    kind === "issue"
      ? Option.match(asIssue(item), { onNone: () => null, onSome: jsonOfDetail })
      : Option.match(asPullRequest(item), { onNone: () => null, onSome: jsonOfDetail });
  return isFired(fired) ? fired : null;
};

export const kindOf = (trigger: AutomationTrigger | null) =>
  trigger?.type === "pullRequestOpened"
    ? ("pullRequest" as const)
    : trigger?.type === "issueOpened" || trigger?.type === "issueChanged"
      ? ("issue" as const)
      : null;

/** A pull request read at `url` as the listing gives it: open, with the host its address names. */
const listedAs = (read: PullRequestDetail, url: string) => {
  const host = sourceControlDefinitions.parseChangeRequestUrl(url)?.link.host;
  return read.state === "open" && host !== undefined ? { ...read, host } : null;
};

/**
 * The item at this address, read now, as the trigger would give it; null when it does not suit.
 * `body` adds its description, which no listing gives.
 */
export const itemAt = Effect.fnUntraced(function* (
  trigger: AutomationTrigger | null,
  url: string,
  { body = false } = {},
) {
  const kind = kindOf(trigger);
  if (trigger === null || kind === null) return null;
  const forge = yield* WorkflowForge;
  const project =
    "project" in trigger && typeof trigger.project === "string" ? trigger.project : "";
  const address = { project, url: url.trim() };
  // Another team's issue is refused here; another repository's pull request, by its read.
  if (kind === "issue" && !(yield* forge.issues.owns(address))) return null;
  const read =
    kind === "issue"
      ? yield* forge.issues.read(address, { anew: true })
      : listedAs(yield* forge.pullRequests.read(address, { anew: true }), address.url);
  const fired = read === null ? null : firedOf(read, kind);
  if (read === null || fired === null || !suits(trigger, fired)) return null;
  return body ? { ...fired, body: read.body } : fired;
});

/**
 * What a try can run on: the last run's item as it is now, if it still suits, then the newest that
 * do; of a tracker shared with other work, only issues already as an issue change waits for.
 * `unanswered` services were down, `waiting` ones ask to wait. `isRead`: the first was read alone.
 */
export const tryItems = Effect.fnUntraced(function* (
  trigger: AutomationTrigger | null,
  last: typeof Fired.Type | null,
  options: { readonly body?: boolean } = {},
) {
  const kind = kindOf(trigger);
  if (trigger === null || kind === null) {
    return { items: [], unanswered: [], waiting: [], isRead: false };
  }
  const forge = yield* WorkflowForge;
  const project =
    "project" in trigger && typeof trigger.project === "string" ? trigger.project : "";
  const to = trigger.type === "issueChanged" ? (trigger.to ?? "") : "";
  const sources: ReadonlyArray<ForgeSource<Issue | PullRequest>> =
    trigger.type === "issueChanged"
      ? yield* forge.issues.sourcePage({
          project,
          state: "all",
          sort: "updated",
          limit: 20,
          ...(trigger.change === "label"
            ? { labels: [to] }
            : trigger.change === "assignee"
              ? { assignee: to }
              : { stateName: to }),
        })
      : kind === "issue"
        ? yield* forge.issues.sourcePage({ project, sort: "created", limit: 20 })
        : yield* forge.pullRequests.sourcePage({ project, sort: "created", limit: 20 });
  const by = trigger.type === "issueChanged" ? "updatedAt" : "createdAt";
  const entries = sources
    .flatMap((source) => source.entries)
    .toSorted((left, right) => right[by].localeCompare(left[by]));
  const listed = entries.flatMap((item) => {
    const fired = firedOf(item, kind);
    return fired !== null && suits(trigger, fired) ? [fired] : [];
  });
  const lastUrl = last !== null && suits(trigger, last) ? last["url"] : undefined;
  // Closed or changed since, it would be refused for real: what is listed is what it is now.
  const known =
    typeof lastUrl === "string" ? listed.find((item) => item["url"] === lastUrl) : undefined;
  const read =
    typeof lastUrl === "string" && known === undefined
      ? yield* itemAt(trigger, lastUrl, options).pipe(Effect.orElseSucceed(() => null))
      : null;
  const again = known ?? read;
  const down = sources.filter((source) => source.state === "down");
  return {
    items: [
      ...(again === null ? [] : [again]),
      ...listed.filter((item) => again === null || item["url"] !== again["url"]),
    ],
    unanswered: [...new Set(down.map((source) => source.name))],
    waiting: [
      ...new Set(down.flatMap((source) => (source.asksToWait === true ? [source.name] : []))),
    ],
    isRead: read !== null,
  };
});

/** Whether a step's value is only the address of what started the run. */
const isTriggerAddress = (value: AutomationValue | undefined) => {
  const [only, ...more] = value ?? [];
  return (
    only !== undefined &&
    more.length === 0 &&
    isAutomationReferencePart(only) &&
    only.ref.step === AUTOMATION_TRIGGER_ID &&
    only.ref.path.join(".") === "url"
  );
};

/** Which issue or pull request this is, whatever its title and so its address became. */
export const thingOf = (fired: typeof Fired.Type) =>
  JSON.stringify([
    fired["host"] ?? null,
    fired["scope"] ?? fired["repository"] ?? null,
    fired["key"] ?? fired["number"] ?? null,
  ]);

/**
 * All that the steps of `graph` read of the item that starts them, as text: while it stays the
 * same, what a try showed of it is what a run does. A step that writes on the item itself only
 * needs it to be that one: its address follows its title.
 */
export const readOf = (graph: AutomationGraph, fired: typeof Fired.Type) => {
  const read = new Map<string, Schema.Json>();
  for (const step of graph.steps) {
    const target =
      step.type === "issue" ? step.issue : step.type === "pullRequest" ? step.pullRequest : null;
    for (const value of automationUsedValues(step)) {
      if (value === target && isTriggerAddress(value)) continue;
      for (const part of value ?? []) {
        if (!isAutomationReferencePart(part) || part.ref.step !== AUTOMATION_TRIGGER_ID) continue;
        const found = lookup(fired, part.ref.path) ?? null;
        // A tracker gives an item's labels and people in no set order.
        read.set(
          JSON.stringify(part.ref.path),
          Array.isArray(found)
            ? found.toSorted((left, right) =>
                JSON.stringify(left).localeCompare(JSON.stringify(right)),
              )
            : found,
        );
      }
    }
  }
  return JSON.stringify([
    thingOf(fired),
    [...read].toSorted(([left], [right]) => left.localeCompare(right)),
  ]);
};

/** The items a try shows to choose from, as people name them. */
const listedItems = (items: ReadonlyArray<typeof Fired.Type>) =>
  items.flatMap((item) => itemOf(item) ?? []);

/** `from` and the steps it leads to. */
const reachedFrom = (graph: AutomationGraph, from: string) => {
  const reached = new Set([from]);
  for (const at of reached) {
    for (const link of graph.links) if (link.from === at) reached.add(link.to);
  }
  return reached;
};

/** A step a try of `graph` can come to that uses what starts it, with which info of it. */
export const startUse = (graph: AutomationGraph) => {
  const reached = reachedFrom(graph, AUTOMATION_TRIGGER_ID);
  for (const step of graph.steps) {
    if (!reached.has(step.id)) continue;
    const used = automationUsedValues(step)
      .flatMap((value) => value ?? [])
      .filter(isAutomationReferencePart)
      .find(({ ref }) => ref.step === AUTOMATION_TRIGGER_ID);
    if (used !== undefined) return { step, info: used.ref.path.join(".") };
  }
  return null;
};

/** What the steps from `from` on use of the ones before them, as text. */
const usedAfter = (
  graph: AutomationGraph,
  from: string,
  results: ReadonlyMap<string, Schema.Json>,
) => {
  const reached = reachedFrom(graph, from);
  return JSON.stringify(
    graph.steps
      .filter((each) => reached.has(each.id))
      .flatMap(automationUsedValues)
      .flatMap((value) => value ?? [])
      .flatMap((part) =>
        isAutomationReferencePart(part)
          ? [lookup(results.get(part.ref.step), part.ref.path) ?? null]
          : [],
      ),
  );
};

/** Past this many steps, all the ways through a graph are too many: the next one needs itself. */
const STEPS_SHOWN = 1_000;

/** The step after `from`, on one way out of it. */
export const nextIn = (graph: AutomationGraph, from: string, branch?: "yes" | "no") =>
  graph.links.find((link) => link.from === from && link.branch === branch)?.to;

/**
 * Goes through `graph` as a run would, writing nothing, `attempt` saying what each step does: as
 * if each approval were given, then what each leads to refused; or up to the next one, with
 * `untilAsked`.
 */
export const walkerOf = (
  graph: AutomationGraph,
  attempt: (
    each: AutomationStep,
    results: ReadonlyMap<string, Schema.Json>,
  ) => Effect.Effect<Done, TryFailure, WorkflowForge>,
  { untilAsked = false } = {},
) => {
  const steps = new Map(graph.steps.map((each) => [each.id, each] as const));
  const next = (from: string, branch?: "yes" | "no") => nextIn(graph, from, branch);
  const refusals: Array<{
    readonly step: string;
    readonly after: ReadonlyArray<string>;
    readonly steps: Array<AutomationTryStep>;
  }> = [];
  const told = new Set<string>();
  let walked = 0;
  const walk = Effect.fnUntraced(function* (
    from: string | undefined,
    before: ReadonlyMap<string, Schema.Json>,
    shown: Array<AutomationTryStep>,
    passed: ReadonlySet<string>,
    /** The steps whose result only a run knows. */
    unsure: ReadonlySet<string>,
    /** The approvals refused on the way here. */
    after: ReadonlyArray<string> = [],
  ): Effect.fn.Return<void, never, WorkflowForge> {
    const results = new Map(before);
    const seen = new Set(passed);
    const guesses = new Set(unsure);
    for (let at = from; at !== undefined && !seen.has(at);) {
      seen.add(at);
      const each = steps.get(at);
      if (each === undefined) return;
      walked += 1;
      if (walked > STEPS_SHOWN) {
        shown.push({ step: each.id, outcome: "skipped", needs: each.id });
        return;
      }
      // An info that is empty here, or whose step is gone, is said: the step would go on without it.
      const infos = infosOf(each, results);
      const empty = [
        ...new Set(
          infos.flatMap(({ step, path, value }) =>
            textOf(value).trim() === "" ? [`${step}:${path.join(".")}`] : [],
          ),
        ),
      ];
      const said = empty.length === 0 ? {} : { empty };
      // What the owner said to an approval is known on each way out of it; the rest of it is not.
      const guessed = infos.filter(
        ({ step, path }) =>
          guesses.has(step) && !(steps.get(step)?.type === "approval" && path[0] === "approved"),
      );
      const missing = guessed.find(
        ({ step, value }) =>
          value === undefined && (step !== AUTOMATION_TRIGGER_ID || each.type === "condition"),
      );
      const tried: Result.Result<Done, TryFailure | null> =
        missing !== undefined && !isBeyond(each)
          ? Result.fail(null)
          : yield* attempt(each, results).pipe(Effect.result);
      // It fails, or cannot be said, only for what a run alone knows: that is no failure.
      const guess = isBeyond(each) ? undefined : (missing ?? guessed[0]);
      if (Result.isFailure(tried) && guess === undefined) {
        shown.push({
          step: each.id,
          outcome: "failed",
          ...(tried.failure === null
            ? {}
            : { text: tried.failure.reason, failure: tried.failure.failure }),
          ...said,
        });
        return;
      }
      const isApproval = each.type === "approval";
      const done: Done = Result.isSuccess(tried)
        ? tried.success
        : {
            shown: { step: each.id, outcome: "skipped", needs: guess?.step ?? each.id },
            result: isApproval ? { approved: true } : null,
          };
      shown.push(Result.isSuccess(tried) ? { ...done.shown, ...said } : done.shown);
      if (Result.isFailure(tried) && each.type === "condition") return;
      if (isApproval && untilAsked) return;
      if (done.isGuess === true || guess !== undefined) guesses.add(each.id);
      const refused = each.type === "approval" ? next(each.id, "no") : undefined;
      if (refused !== undefined) {
        const without = new Map(results).set(each.id, { approved: false });
        // Met again on another path, it is told again only if something there reads otherwise.
        const key = `${each.id} ${usedAfter(graph, refused, without)}`;
        if (!told.has(key)) {
          told.add(key);
          const refusal = { step: each.id, after, steps: [] };
          refusals.push(refusal);
          yield* walk(refused, without, refusal.steps, seen, guesses, [...after, each.id]);
        }
      }
      results.set(each.id, done.result);
      const branch = isApproval ? "yes" : done.shown.branch;
      at = next(each.id, branch === "yes" || branch === "no" ? branch : undefined);
    }
  });
  return { walk, refusals };
};

/** Walks `graph` from its trigger on `fired`. */
export const tryGraph = Effect.fnUntraced(function* (
  graph: AutomationGraph,
  fired: typeof Fired.Type | null,
  /** What else it could be tried on, for the person to choose. */
  items: ReadonlyArray<typeof Fired.Type> = [],
  /** What each bot's step gave the last run, by step id: a try launches no bot. */
  answered: Readonly<Record<string, Schema.Json>> = {},
  /** The services that did not say what they have. */
  unanswered: ReadonlyArray<string> = [],
  /** Those of them that asked to wait. */
  waiting: ReadonlyArray<string> = [],
) {
  const title = fired === null ? undefined : fired["title"];
  const shown: Array<AutomationTryStep> = [
    {
      step: "trigger",
      outcome: "read",
      ...(typeof title === "string" ? { text: title } : {}),
    },
  ];
  // By hand or by the clock, who starts it and when are those of the run, not of the last one.
  const startedBy = graph.trigger?.type;
  const isTriggerGuess =
    fired === null ||
    startedBy === "manual" ||
    startedBy === "time" ||
    startedBy === "interval" ||
    startedBy === "scheduledTask";
  const { walk, refusals } = walkerOf(graph, (each, results) =>
    tryStep(each, results, answered[each.id], (step, known) => writtenOn(step, known, fired)),
  );
  yield* walk(
    nextIn(graph, "trigger"),
    new Map([["trigger", fired ?? {}]]),
    shown,
    new Set(),
    new Set(isTriggerGuess ? [AUTOMATION_TRIGGER_ID] : []),
  );
  const url = fired === null ? undefined : fired["url"];
  return {
    on: fired === null ? null : nameOf(fired),
    ...(typeof url === "string" ? { url } : {}),
    ...(kindOf(graph.trigger) === null ? {} : { items: listedItems(items) }),
    ...(unanswered.length === 0 ? {} : { unanswered }),
    ...(waiting.length === 0 ? {} : { waiting }),
    steps: shown,
    ...(refusals.length === 0 ? {} : { refusals }),
  } satisfies AutomationTryResult;
});
