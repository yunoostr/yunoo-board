// What each answer to an approval leads to, told when the owner is asked. The steps are gone
// through as a try does, from the answer on and with what the run has so far, so what is told is
// what a run would write; the items are then read as they are now, and nothing is written.
import {
  type AutomationGraph,
  type AutomationInboxAhead,
  type AutomationInboxChange,
  type AutomationInboxIssue,
  type AutomationInboxTarget,
  type AutomationStep,
  type AutomationTryStep,
  type AutomationValue,
  isAutomationReferencePart,
  isAutomationTextPart,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { WorkflowForge, WorkflowForgeError } from "../workflows/WorkflowForge.ts";
import { changeValue } from "./AutomationInbox.ts";
import { heldText, nextIn, tryStep, walkerOf } from "./automationTry.ts";
import { addressOf, type IssueStep, lookup, type PullRequestStep } from "./automationValues.ts";
import { causeOf } from "./stepFailures.ts";

type Results = ReadonlyMap<string, Schema.Json>;
type ItemStep = IssueStep | PullRequestStep;

const sameSet = (left: ReadonlySet<string>, right: ReadonlySet<string>) =>
  left.size === right.size && [...left].every((each) => right.has(each));

export const labelKeysOf = (names: ReadonlyArray<string>, tracker: string) =>
  new Set(names.map((name) => changeValue("label", name, false, tracker)));

export const areLabels = (
  carried: ReadonlyArray<string>,
  labels: ReadonlyArray<string>,
  tracker: string,
) => sameSet(labelKeysOf(carried, tracker), labelKeysOf(labels, tracker));

/** A login's case never matters, whatever the tracker. */
export const assigneeKey = (login: string) => changeValue("assignee", login, false, "");

export const isOnlyAssignee = (logins: ReadonlyArray<string>, assignee: string) =>
  sameSet(new Set(logins.map(assigneeKey)), new Set([assigneeKey(assignee)]));

export const carriesLabels = (carried: ReadonlyArray<string>, labels: ReadonlyArray<string>) => {
  const names = new Set(carried.map((label) => label.toLowerCase()));
  return labels.every((label) => names.has(label.toLowerCase()));
};

/** A commit as the host names it: hexadecimal, and long enough to name one commit. */
export const isCommit = (sha: string) => /^[0-9a-f]{7,64}$/i.test(sha);

export const sameCommit = (left: string, right: string) =>
  left.toLowerCase().startsWith(right.toLowerCase()) ||
  right.toLowerCase().startsWith(left.toLowerCase());

/** The commit the latest approved approval of this run showed for a merge step, if one did. */
export const approvedHead = (
  { results, approvals }: { readonly results: Results; readonly approvals: ReadonlySet<string> },
  mergeStep: string,
) => {
  let head: string | undefined;
  for (const [step, result] of results) {
    if (!approvals.has(step) || lookup(result, ["approved"]) !== true) continue;
    const pinned = lookup(result, ["heads", mergeStep]);
    if (typeof pinned === "string") head = pinned;
  }
  return head;
};

/** A bot step's bot, as the inbox finds it. */
export const botOf = (each: Extract<AutomationStep, { readonly type: "bot" }>) => ({
  id: each.bot ?? "",
  ...(each.environment === undefined ? {} : { environment: each.environment }),
});

/** The steps from `from` on, itself included, whatever the ways to them. */
const reachedFrom = (graph: AutomationGraph, from: string | undefined) => {
  const reached = new Set(from === undefined ? [] : [from]);
  for (const at of reached) {
    for (const link of graph.links) if (link.from === at) reached.add(link.to);
  }
  return graph.steps.filter((each) => reached.has(each.id));
};

const isMerge = (each: AutomationStep): each is PullRequestStep =>
  each.type === "pullRequest" && each.action === "merge";

const writes = (each: AutomationStep): each is ItemStep =>
  (each.type === "issue" || each.type === "pullRequest") && each.action !== "read";

const targetValueOf = (each: ItemStep) => (each.type === "issue" ? each.issue : each.pullRequest);

/** Whether every step `value` reads from has run. */
const isReady = (value: AutomationValue | undefined, results: Results) =>
  (value ?? []).every((part) => !isAutomationReferencePart(part) || results.has(part.ref.step));

const itemKey = (each: ItemStep, results: Results) =>
  JSON.stringify([each.type, addressOf(each, results)]);

/** An item by the address its service gives: two addresses may name the same one. */
const seenKey = ({ kind, url }: Seen["target"]) => JSON.stringify([kind, url]);

/** How long an issue or a pull request may take to read before the owner is asked. */
const READ_WITHIN = "5 seconds";

export const PinnedMerge = Schema.Struct({
  step: Schema.String,
  url: Schema.String,
  name: Schema.String,
  headSha: Schema.String,
  title: Schema.optionalKey(Schema.String),
  service: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(Schema.String),
});

/**
 * The head of each pull request a "yes" to `approval` may merge. One that does not answer fails
 * the step, which tries again: no merge is asked about without its commit.
 */
export const pinMerges = Effect.fnUntraced(function* (
  graph: AutomationGraph,
  approval: string,
  results: Results,
) {
  const forge = yield* WorkflowForge;
  const pins = yield* Effect.forEach(
    // A pull request named by a step after the approval is not known yet: that merge refuses.
    reachedFrom(graph, nextIn(graph, approval, "yes"))
      .filter(isMerge)
      .filter((merge) => isReady(merge.pullRequest, results)),
    (merge) => {
      const address = addressOf(merge, results);
      return forge.pullRequests.read(address).pipe(
        Effect.timeoutOrElse({
          duration: READ_WITHIN,
          orElse: () =>
            Effect.fail(
              new WorkflowForgeError({
                reason: `${address.url} took too long to read.`,
                trouble: "unavailable",
              }),
            ),
        }),
        Effect.map((detail): ReadonlyArray<typeof PinnedMerge.Type> =>
          detail.headSha === undefined
            ? []
            : [
                {
                  step: merge.id,
                  url: detail.url,
                  name: `${detail.repository}#${detail.number}`,
                  headSha: detail.headSha,
                  title: detail.title,
                  service: detail.provider,
                  state: detail.state,
                },
              ],
        ),
      );
    },
    { concurrency: "unbounded" },
  );
  return pins.flat();
});

/** What goes by a step the run has not done, and when it stops being sure. */
interface Path {
  readonly met: ReadonlyArray<{ readonly each: AutomationStep; readonly told: AutomationTryStep }>;
  /** What may come after the last step met, by an answer or a condition not known yet. */
  readonly later: ReadonlyArray<AutomationStep>;
  readonly end: "done" | "asks" | "undecided" | "fails";
}

/** The steps after an answer, up to the next question or to what only the run will tell. */
const pathFrom = Effect.fnUntraced(function* (
  graph: AutomationGraph,
  approval: string,
  approve: boolean,
  results: Results,
): Effect.fn.Return<Path, never, WorkflowForge> {
  const { walk } = walkerOf(
    graph,
    (each, known) =>
      // What it reads may have changed by the time the owner answers.
      (each.type === "issue" || each.type === "pullRequest") && each.action === "read"
        ? Effect.succeed({
            shown: { step: each.id, outcome: "skipped" },
            result: null,
            isGuess: true,
          })
        : tryStep(each, known, undefined, () => Effect.succeed(null)),
    { untilAsked: true },
  );
  const shown: Array<AutomationTryStep> = [];
  yield* walk(
    nextIn(graph, approval, approve ? "yes" : "no"),
    new Map(results).set(approval, { approved: approve }),
    shown,
    new Set(results.keys()),
    new Set([approval]),
  );
  const steps = new Map(graph.steps.map((each) => [each.id, each] as const));
  const met = shown.flatMap((told) => {
    const each = steps.get(told.step);
    return each === undefined ? [] : [{ each, told }];
  });
  const last = met.at(-1);
  if (last === undefined) return { met, later: [], end: "done" };
  const { each, told } = last;
  const before = met.slice(0, -1);
  if (told.outcome === "failed") return { met: before, later: [], end: "fails" };
  const isAsked = each.type === "approval";
  if (!isAsked && !(each.type === "condition" && told.outcome === "skipped")) {
    return { met, later: [], end: "done" };
  }
  return {
    met: before,
    later: reachedFrom(graph, each.id).filter((after) => after.id !== each.id),
    end: isAsked ? "asks" : "undecided",
  };
});

/** What a step does to its item, as far as it is known now; null when it changes nothing. */
const changeOf = (
  each: ItemStep,
  told: AutomationTryStep,
  results: Results,
): AutomationInboxChange | null => {
  const action = each.action ?? "";
  const made = { step: each.id, action };
  const written =
    action === "comment"
      ? each.body
      : each.type === "issue" && action === "create"
        ? each.issueTitle
        : each.type === "issue" && action === "replaceAssignees"
          ? each.assignee
          : undefined;
  if (told.outcome !== "held" && !isReady(written, results)) {
    // Words of the owner's are written whatever the run puts beside them.
    const isSure = (written ?? []).some(
      (part) => isAutomationTextPart(part) && part.text.trim() !== "",
    );
    return isSure && action !== "replaceAssignees" ? made : { ...made, unsure: true };
  }
  const value = (told.outcome === "held" ? (told.text ?? "") : heldText(each, results)).trim();
  if (value === "" && action !== "replaceLabels") return null;
  return action === "comment" ? made : { ...made, value };
};

/** An issue or a pull request as it was read before the owner is asked, or why it was not. */
interface Seen {
  readonly target: Omit<AutomationInboxTarget, "changes">;
  /** The names its state can take; absent when it was not read. */
  readonly states?: ReadonlyArray<string>;
  readonly blocked?: string;
  /** The commit a pull request is at. */
  readonly headSha?: string;
  /** Its state, labels and assignees, as the steps before leave them. */
  state?: string;
  labels?: ReadonlyArray<string>;
  assignees?: ReadonlyArray<string>;
}

/** The services of a project, none of them named when they cannot be told in time. */
const servicesOf = Effect.fnUntraced(function* (project: string) {
  const forge = yield* WorkflowForge;
  const known = yield* forge.issues.servicesOf(project).pipe(
    Effect.timeoutOption(READ_WITHIN),
    Effect.orElseSucceed(() => Option.none()),
  );
  return Option.getOrElse(known, () => ({ issues: null, pullRequests: null }));
});

/** Reads the item of a step. A service that is down holds up no question: it is said to be. */
const seenBy = Effect.fnUntraced(function* (each: ItemStep, results: Results) {
  const forge = yield* WorkflowForge;
  const address = addressOf(each, results);
  const kind = each.type;
  const read: Effect.Effect<Seen, WorkflowForgeError> =
    kind === "issue"
      ? Effect.map(forge.issues.read(address), (detail) => ({
          target: {
            kind,
            service: detail.tracker,
            name: detail.displayKey,
            title: detail.title,
            url: detail.url,
          },
          states: detail.states.map((known) => known.name),
          state: detail.state.name,
          labels: detail.labels.map((label) => label.name),
          assignees: detail.assignees.map((assignee) => assignee.login),
        }))
      : Effect.map(forge.pullRequests.read(address), (detail) => ({
          target: {
            kind,
            service: detail.provider,
            name: `${detail.repository}#${detail.number}`,
            title: detail.title,
            url: detail.url,
          },
          state: detail.state,
          labels: detail.labels.map((label) => label.name),
          ...(detail.headSha === undefined ? {} : { headSha: detail.headSha }),
        }));
  const unread = Effect.fnUntraced(function* (
    code: string,
    known: string | undefined,
  ): Effect.fn.Return<Seen, never, WorkflowForge> {
    const services = yield* servicesOf(address.project);
    const service = known ?? (kind === "issue" ? services.issues : services.pullRequests);
    const target = {
      kind,
      ...(service === null ? {} : { service }),
      name: address.url,
      url: address.url,
    };
    return code === "missingItem"
      ? { target, blocked: code }
      : { target: { ...target, unread: code === "failed" ? "unavailable" : code } };
  });
  return yield* read.pipe(
    Effect.timeoutOption(READ_WITHIN),
    Effect.flatMap(
      Option.match({
        onNone: () => unread("unavailable", undefined),
        onSome: (seen) => Effect.succeed(seen),
      }),
    ),
    Effect.catch((error) => {
      const { code, service } = causeOf(error);
      return unread(code, service);
    }),
  );
});

/** Whether the item, as `seen`, is already as the step would leave it. */
const isDone = (each: ItemStep, { value = "" }: AutomationInboxChange, seen: Seen) => {
  const labels = each.labels ?? [];
  switch (each.action) {
    case "setState":
      return seen.state === value;
    case "replaceLabels":
      return seen.labels !== undefined && areLabels(seen.labels, labels, seen.target.service ?? "");
    case "replaceAssignees":
      return seen.assignees !== undefined && isOnlyAssignee(seen.assignees, value);
    case "label":
      return seen.labels !== undefined && carriesLabels(seen.labels, labels);
    default:
      return false;
  }
};

interface Known {
  readonly results: Results;
  /** The approval steps of the graph: only their results say which commit may merge. */
  readonly approvals: ReadonlySet<string>;
  readonly items: ReadonlyMap<string, Seen>;
  /** The key of an item, by the key of each address the steps give for it. */
  readonly keys: ReadonlyMap<string, string>;
  /** The issue tracker of each project a step files an issue in. */
  readonly trackers: ReadonlyMap<string, string>;
  /** What this answer lets merge, with the approvals given before it. */
  readonly pins: ReadonlyArray<typeof PinnedMerge.Type>;
}

/** What a merge step merges, and why it cannot; null once it is merged. */
const mergeOf = (each: PullRequestStep, known: Known, seen: Seen | undefined) => {
  const pin = known.pins.find((pinned) => pinned.step === each.id);
  const head = pin?.headSha ?? approvedHead(known, each.id);
  const state = pin?.state ?? seen?.state;
  if (state === "merged") return null;
  const url = isReady(each.pullRequest, known.results)
    ? addressOf(each, known.results).url
    : undefined;
  const target =
    pin === undefined
      ? (seen?.target ?? { kind: each.type, ...(url === undefined ? {} : { name: url, url }) })
      : {
          kind: each.type,
          ...(pin.service === undefined ? {} : { service: pin.service }),
          name: pin.name,
          ...(pin.title === undefined ? {} : { title: pin.title }),
          url: pin.url,
        };
  const blocked =
    head === undefined || !isCommit(head)
      ? "notApproved"
      : state === "closed"
        ? "closed"
        : pin === undefined && seen?.headSha !== undefined && !sameCommit(seen.headSha, head)
          ? "newCommits"
          : seen?.blocked;
  return {
    target,
    change: {
      step: each.id,
      action: "merge",
      ...(head === undefined ? {} : { value: head }),
      ...(blocked === undefined ? {} : { blocked }),
    },
  };
};

/** Tells what the steps after an answer do, from what they would write and the items they are on. */
const toldAhead = ({ met, later, end }: Path, known: Known): AutomationInboxAhead => {
  const { results } = known;
  const targets: Array<{ readonly key: string; told: AutomationInboxTarget }> = [];
  const items = new Map<string, Seen>();
  for (const [key, seen] of known.items) items.set(key, { ...seen });
  const add = (
    key: string,
    target: Omit<AutomationInboxTarget, "changes">,
    change: AutomationInboxChange,
  ) => {
    const same = targets.find((each) => each.key === key);
    if (same === undefined) targets.push({ key, told: { ...target, changes: [change] } });
    else same.told = { ...same.told, changes: [...same.told.changes, change] };
    return change.blocked !== undefined;
  };
  // A bot, a workflow or a wait leaves time for what was read to change.
  let fresh = true;
  let stoppedAt = met.length;
  for (const [index, { each, told }] of met.entries()) {
    if (["bot", "prompt", "workflow", "wait"].includes(each.type)) fresh = false;
    if (!writes(each)) continue;
    const hasTarget = isReady(targetValueOf(each), results);
    const address = hasTarget && each.action !== "create" ? itemKey(each, results) : each.id;
    const pinned = known.pins.find((pin) => pin.step === each.id);
    const key =
      known.keys.get(address) ??
      (pinned === undefined ? address : seenKey({ kind: each.type, url: pinned.url }));
    const seen = items.get(key);
    if (isMerge(each)) {
      const merge = mergeOf(each, known, seen);
      if (merge === null) continue;
      if (add(key, merge.target, merge.change)) {
        stoppedAt = index;
        break;
      }
      // A merge may close the issues it is linked to.
      fresh = false;
      continue;
    }
    const change = changeOf(each, told, results);
    if (change === null) continue;
    if (seen === undefined) {
      const service = each.action === "create" ? known.trackers.get(each.project ?? "") : undefined;
      add(key, { kind: each.type, ...(service === undefined ? {} : { service }) }, change);
      continue;
    }
    // Made already by a step just before it.
    const isRepeated = targets
      .find((target) => target.key === key)
      ?.told.changes.some((made) => made.action === change.action && made.value === change.value);
    if (fresh && isRepeated === true && isDone(each, change, seen)) continue;
    // It may have moved by the time the owner answers: the change is told, never left out.
    const asked = known.items.get(key);
    const already =
      change.unsure !== true &&
      asked !== undefined &&
      [asked, seen].every((item) => isDone(each, change, item))
        ? { already: true as const }
        : {};
    const isGone =
      each.action === "setState" &&
      seen.states !== undefined &&
      !seen.states.includes(change.value ?? "");
    const blocked = seen.blocked ?? (isGone ? "missingState" : undefined);
    if (
      add(key, seen.target, {
        ...change,
        ...already,
        ...(blocked === undefined ? {} : { blocked }),
      })
    ) {
      stoppedAt = index;
      break;
    }
    if (each.action === "setState") seen.state = change.value ?? "";
    if (each.action === "replaceAssignees") {
      seen.assignees = change.value === undefined ? [] : [change.value];
    }
    if (each.action === "replaceLabels") seen.labels = each.labels ?? [];
    if (each.action === "label") seen.labels = [...(seen.labels ?? []), ...(each.labels ?? [])];
  }
  const stops = end === "fails" || stoppedAt < met.length;
  const reached = [...met.slice(0, stoppedAt).map(({ each }) => each), ...(stops ? [] : later)];
  const bots = new Map(
    reached.flatMap((each) => {
      if (each.type !== "bot" && (each.type !== "prompt" || each.bot === undefined)) return [];
      const bot = each.type === "bot" ? botOf(each) : { id: each.bot ?? "" };
      return [[JSON.stringify(bot), bot] as const];
    }),
  );
  const workflows = new Set(
    reached.flatMap((each) => (each.type === "workflow" ? [each.workflow ?? ""] : [])),
  );
  return {
    targets: targets.map((each) => each.told),
    ...(bots.size === 0 ? {} : { bots: [...bots.values()] }),
    ...(workflows.size === 0 ? {} : { workflows: [...workflows] }),
    // A prompt sent to no bot has no line of its own there.
    ...((!stops && later.some(writes)) ||
    reached.some((each) => each.type === "prompt" && each.bot === undefined)
      ? { more: true }
      : {}),
    ...(!stops && end === "asks" ? { asksAgain: true } : {}),
    ...(!stops && end === "undecided" && later.some((each) => each.type === "approval")
      ? { mayAskAgain: true }
      : {}),
    ...(reached.some((each) => each.type === "notify") ? { tells: true } : {}),
    ...(stops ? { stops: true } : {}),
  };
};

/** What an older app reads of a "yes": the issues it changes, and whether there is more to it. */
const olderApproval = ({ targets, bots, workflows, more, stops }: AutomationInboxAhead) => {
  let rest = more === true || stops === true;
  const issues = targets.flatMap((target): ReadonlyArray<AutomationInboxIssue> => {
    const { kind, service, name, title, url, changes } = target;
    if (kind === "pullRequest" && changes.every((change) => change.action === "merge")) return [];
    const made = changes.filter((change) => change.blocked === undefined);
    if (
      kind !== "issue" ||
      service === undefined ||
      name === undefined ||
      title === undefined ||
      url === undefined ||
      made.length === 0
    ) {
      rest = true;
      return [];
    }
    return [{ tracker: service, name, title, url, changes: made }];
  });
  return {
    ...(issues.length === 0 ? {} : { issues }),
    ...(rest ? { mayChangeMore: true as const } : {}),
    ...(bots === undefined ? {} : { botsAfter: bots }),
    ...(workflows === undefined ? {} : { workflowsAfter: workflows }),
  };
};

/** What an approval says of its two answers, read at the same time and within seconds. */
export const aheadOf = Effect.fnUntraced(function* (
  graph: AutomationGraph,
  approval: string,
  run: Omit<Known, "items" | "keys" | "trackers">,
) {
  const { results } = run;
  const yes = yield* pathFrom(graph, approval, true, results);
  const no = yield* pathFrom(graph, approval, false, results);
  const written = [...yes.met, ...no.met].flatMap(({ each, told }) =>
    writes(each) ? [{ each, told }] : [],
  );
  const onItems = new Map(
    written.flatMap(({ each, told }) =>
      each.action !== "create" &&
      isReady(targetValueOf(each), results) &&
      (isMerge(each)
        ? approvedHead(run, each.id) !== undefined
        : changeOf(each, told, results) !== null)
        ? [[itemKey(each, results), each] as const]
        : [],
    ),
  );
  const filing = new Set(
    written.flatMap(({ each }) => (each.action === "create" ? [each.project ?? ""] : [])),
  );
  const [items, trackers] = yield* Effect.all(
    [
      Effect.forEach(
        onItems,
        ([key, each]) => Effect.map(seenBy(each, results), (seen) => [key, seen] as const),
        { concurrency: "unbounded" },
      ),
      Effect.forEach(
        filing,
        (project) =>
          Effect.map(servicesOf(project), ({ issues }) =>
            issues === null ? [] : [[project, issues] as const],
          ),
        { concurrency: "unbounded" },
      ),
    ],
    { concurrency: "unbounded" },
  );
  const keys = new Map(
    items.map(([address, seen]) => {
      const isRead = seen.target.unread === undefined && seen.blocked === undefined;
      return [address, isRead ? seenKey(seen.target) : address] as const;
    }),
  );
  const known = {
    ...run,
    items: new Map(items.map(([address, seen]) => [keys.get(address) ?? address, seen] as const)),
    keys,
    trackers: new Map(trackers.flat()),
  };
  const ifApproved = toldAhead(yes, known);
  return {
    ...olderApproval(ifApproved),
    ifApproved,
    ifRefused: toldAhead(no, { ...known, pins: [] }),
  };
});
