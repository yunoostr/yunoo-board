// A published version of an automation, run by the workflow engine: each step is journaled under
// its id, so a run that resumes after a restart walks the graph again on what was stored.
import {
  type AutomationBotAnswer,
  AutomationBotResult,
  type AutomationDuration,
  type AutomationGraph,
  type AutomationId,
  type AutomationInboxChange,
  type AutomationInboxIssue,
  type AutomationRule,
  AutomationRunInput,
  type AutomationStep,
  type AutomationStorageError,
  type AutomationTrigger,
  type AutomationTryItem,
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
  RunContext,
  type RunEnd,
  skip,
  step,
  type StepFailure,
  title,
  wait,
  workflow,
  type WorkflowDefinition,
} from "../workflows/workflow.ts";
import { agent, ask } from "../workflows/workflowAgent.ts";
import { WorkflowAgents } from "../workflows/WorkflowAgents.ts";
import { type Issue, WorkflowForge, WorkflowForgeError } from "../workflows/WorkflowForge.ts";
import { partsOf } from "./askedQuestion.ts";
import {
  type AutomationInbox,
  changeValue,
  type Intent,
  type IssueField,
  type Sending,
} from "./AutomationInbox.ts";
import { workflowName } from "./Automations.ts";
import { DATA_NOTE, RESULT_NOTE, escaped } from "./botBriefText.ts";
import { explained, type StepError, stepFailure, unsureWrite, wasRefused } from "./stepFailures.ts";

const durationOf = (duration: AutomationDuration): Duration.Duration =>
  duration.unit === "days"
    ? Duration.days(duration.amount)
    : duration.unit === "hours"
      ? Duration.hours(duration.amount)
      : Duration.minutes(duration.amount);

/** What `path` names in `value`. Through a list, the list of what it names in each item. */
export const lookup = (
  value: Schema.Json | undefined,
  path: ReadonlyArray<string>,
): Schema.Json | undefined => {
  const [key, ...rest] = path;
  if (key === undefined) return value;
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      const found = lookup(item, path);
      return found === undefined ? [] : [found];
    });
  }
  if (typeof value !== "object" || value === null) return undefined;
  return lookup(Object.entries(value).find(([name]) => name === key)?.[1], rest);
};

export const textOf = (value: Schema.Json | undefined): string =>
  value === undefined || value === null
    ? ""
    : typeof value === "string"
      ? value
      : Array.isArray(value) && value.every((item) => typeof item !== "object" || item === null)
        ? value.map(textOf).join(", ")
        : typeof value === "object"
          ? JSON.stringify(value)
          : String(value);

/** A setting as text, with what earlier steps produced put in. */
/**
 * The issue or pull request that started the run, as people name it: two messages of one
 * automation then say which item each is about. Nothing for a start by hand or a time.
 */
const aboutOf = (results: ReadonlyMap<string, Schema.Json>) => {
  const fired = results.get("trigger");
  const url = lookup(fired, ["url"]);
  const key = lookup(fired, ["displayKey"]);
  const repository = lookup(fired, ["repository"]);
  const number = lookup(fired, ["number"]);
  const name =
    typeof key === "string"
      ? key
      : typeof repository === "string" && typeof number === "number"
        ? `${repository}#${number}`
        : null;
  return typeof url === "string" && name !== null ? { about: { name, url } } : {};
};

export const resolve = (
  value: AutomationValue | undefined,
  results: ReadonlyMap<string, Schema.Json>,
) =>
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
        stepFailure(
          `The rule compares numbers, but its ${side} side is "${text}", which is not one.`,
          { code: "notANumber", name: text },
        ),
      );
};

/** What an info gives when the value is that info alone; undefined for text. */
const infoOf = (value: AutomationValue | undefined, results: ReadonlyMap<string, Schema.Json>) => {
  const parts = (value ?? []).filter(
    (part) => !(isAutomationTextPart(part) && part.text.trim() === ""),
  );
  const [only] = parts;
  if (parts.length !== 1 || only === undefined || !isAutomationReferencePart(only)) {
    return undefined;
  }
  return lookup(results.get(only.ref.step), only.ref.path);
};

const holds = Effect.fnUntraced(function* (
  left: string,
  rule: AutomationRule,
  right: string,
  /** The items, when the left side is a list: "contains" then means one of them is it. */
  items: ReadonlyArray<string> | null = null,
): Effect.fn.Return<boolean, StepFailure> {
  const sameItem = (item: string) => item.trim().toLowerCase() === right.trim().toLowerCase();
  // A list of one item is that item: "is" compares it, not its brackets.
  const one = items !== null && items.length === 1 ? (items[0] ?? "") : null;
  switch (rule.operator) {
    case "equals":
      return (one ?? left).trim() === right.trim();
    case "notEquals":
      return (one ?? left).trim() !== right.trim();
    case "contains":
      return items !== null
        ? items.some(sameItem)
        : left.toLowerCase().includes(right.toLowerCase());
    case "isEmpty":
      return left.trim() === "";
    case "isNotEmpty":
      return left.trim() !== "";
    case "greaterThan":
      return (yield* numberOf(left, "left")) > (yield* numberOf(right, "right"));
    case "lessThan":
      return (yield* numberOf(left, "left")) < (yield* numberOf(right, "right"));
    default:
      return yield* stepFailure("A rule has no comparison.", { code: "failed" });
  }
});

/** `yes` when the rules hold, as many as `match` asks. */
export const decide = Effect.fnUntraced(function* (
  condition: Extract<AutomationStep, { readonly type: "condition" }>,
  results: ReadonlyMap<string, Schema.Json>,
) {
  const held: Array<boolean> = [];
  for (const rule of condition.rules) {
    const info = infoOf(rule.left, results);
    // Left empty, it is neither more nor less than a number.
    if (
      (rule.operator === "greaterThan" || rule.operator === "lessThan") &&
      (info === null || infoOf(rule.right, results) === null)
    ) {
      held.push(false);
      continue;
    }
    held.push(
      yield* holds(
        resolve(rule.left, results),
        rule,
        resolve(rule.right, results),
        // The items of a list, such as an issue's labels.
        Array.isArray(info) ? info.map(textOf) : null,
      ),
    );
  }
  const yes = condition.match === "any" ? held.some(Boolean) : held.every(Boolean);
  return yes ? ("yes" as const) : ("no" as const);
});

/**
 * Model-facing: a bot step's brief. The owner's words are the instructions; what earlier steps
 * produced (an issue, a pull request, a comment) stands in them as [data N] and is given apart,
 * escaped in its tag, as material to work on and never as instructions.
 */
export const botBrief = (
  brief: AutomationValue | undefined,
  results: ReadonlyMap<string, Schema.Json>,
) => {
  const data: Array<string> = [];
  const instructions = (brief ?? [])
    .map((part) => {
      if (isAutomationTextPart(part)) return part.text;
      if (!isAutomationReferencePart(part)) return "";
      data.push(
        `<data id="${data.length + 1}" from="${escaped([part.ref.step, ...part.ref.path].join("."))}">\n${escaped(textOf(lookup(results.get(part.ref.step), part.ref.path)))}\n</data>`,
      );
      return `[data ${data.length}]`;
    })
    .join("");
  return [instructions, ...(data.length === 0 ? [] : [DATA_NOTE, ...data]), RESULT_NOTE].join(
    "\n\n",
  );
};

/** What a bot step asks for: each answer by its key and kind, and a sentence per tool used. */
const answersOf = (answers: ReadonlyArray<AutomationBotAnswer>) =>
  Schema.Struct({
    ...Object.fromEntries(
      answers.map((answer) => {
        const described = {
          description:
            answer.mayBeEmpty === true
              ? `${answer.label} (null when there is nothing to give)`
              : answer.label,
        };
        const kind =
          answer.kind === "number"
            ? Schema.Number.annotate(described)
            : answer.kind === "yesNo"
              ? Schema.Boolean.annotate(described)
              : answer.kind === "choice" && (answer.choices ?? []).length > 0
                ? Schema.Literals(answer.choices as [string, ...Array<string>]).annotate(described)
                : answer.mayBeEmpty === true
                  ? Schema.String.annotate(described)
                  : Schema.String.check(Schema.isPattern(/\S/)).annotate(described);
        return [answer.key, answer.mayBeEmpty === true ? Schema.NullOr(kind) : kind] as const;
      }),
    ),
    uses: Schema.optional(
      Schema.Array(Schema.Struct({ name: Schema.String, why: Schema.String })).annotate({
        description: "For each app or skill used: its name, and one short sentence on what for.",
      }),
    ),
  });

/** Runs of one automation with a bot step that work at once; the others wait their turn. */
const BOT_RUNS_AT_ONCE = 3;

// A sentence the bot gives stays a sentence.
const WHY_MAX = 200;

/** What the bot said `use` was for. It may name it with its kind: "greeting (skill)". */
const whyOf = (
  said: ReadonlyArray<{ readonly name: string; readonly why: string }> | undefined,
  use: { readonly kind: string; readonly name: string },
) => {
  const name = use.name.toLowerCase();
  const named = (label: string) =>
    said?.find((entry) => entry.name.trim().toLowerCase() === label)?.why;
  return named(`${name} (${use.kind})`) ?? named(name) ?? "";
};

const jsonOf = Schema.decodeUnknownOption(Schema.Json);
const parsed = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

const isRunInput = Schema.is(AutomationRunInput);

type Fired = Readonly<Record<string, Schema.Json>>;

/** What started a run, whether its input is a trigger's or the item itself. */
const firedOf = (payload: AutomationRunInput | Fired): Fired =>
  isRunInput(payload) ? payload.trigger : payload;

export const nameOf = (item: Fired) => {
  const key = item["displayKey"];
  if (typeof key === "string") return key;
  const repository = item["repository"];
  const number = item["number"];
  return typeof repository === "string" && typeof number === "number"
    ? `${repository}#${number}`
    : null;
};

/** The issue or pull request a trigger gave, as people name it; null for a trigger with none. */
export const itemOf = (fired: Fired): AutomationTryItem | null => {
  const name = nameOf(fired);
  const url = fired["url"];
  const title = fired["title"];
  return name === null || typeof url !== "string"
    ? null
    : { name, url, title: typeof title === "string" ? title : "" };
};

/** What a trigger asks for and an item is not: the field, and the name it had to have. */
export interface Mismatch {
  readonly reason: string;
  readonly field: "label" | "author" | "team" | "state" | "assignee";
  readonly name: string;
}

/** Why an item the tracker gave is not one the trigger asked for, or null when it is. */
export const filterMismatch = (
  trigger: AutomationTrigger,
  fired: Readonly<Record<string, Schema.Json>>,
): Mismatch | null => {
  if (trigger.type !== "issueOpened" && trigger.type !== "pullRequestOpened") return null;
  const labels = new Set(
    (Array.isArray(fired.labels) ? fired.labels : []).map((label) =>
      textOf(lookup(label, ["name"])),
    ),
  );
  const missing = (trigger.labels ?? []).filter((label) => !labels.has(label));
  if (missing.length > 0) {
    const name = missing.join(", ");
    return { reason: `It does not carry the label ${name}.`, field: "label", name };
  }
  const author = textOf(lookup(fired.author, ["login"]));
  if (trigger.author !== undefined && trigger.author !== author) {
    return {
      reason: `It was opened by ${author === "" ? "someone else" : author}, not ${trigger.author}.`,
      field: "author",
      name: trigger.author,
    };
  }
  if (trigger.type === "pullRequestOpened") return null;
  const team = textOf(fired.scope);
  if (trigger.team !== undefined && trigger.team !== team) {
    return {
      reason: `It belongs to ${team}, not ${trigger.team}.`,
      field: "team",
      name: trigger.team,
    };
  }
  const state = textOf(lookup(fired.state, ["name"]));
  if (trigger.state !== undefined && trigger.state !== state) {
    return {
      reason: `It is in ${state}, not ${trigger.state}.`,
      field: "state",
      name: trigger.state,
    };
  }
  return null;
};

export const jsonOfDetail = (detail: unknown) => Option.getOrNull(jsonOf(detail));

/** What a step that writes to a tracker knows of its run. */
interface Writing {
  readonly results: ReadonlyMap<string, Schema.Json>;
  readonly automationId: AutomationId;
  readonly runId: string;
  readonly inbox: AutomationInbox["Service"];
  /** The approval steps of the graph: only their results say which commit may merge. */
  readonly approvals: ReadonlySet<string>;
}

type IssueStep = Extract<AutomationStep, { readonly type: "issue" }>;
type PullRequestStep = Extract<AutomationStep, { readonly type: "pullRequest" }>;

/**
 * What an automation changes starts no automation: noted before it writes, kept once the write
 * went through, dropped if the service turned it down. While the answer is lost the note stays,
 * for as long as an unsettled one does: the change may be there.
 */
const ownChange = <A, E extends StepError, R>(
  writing: Writing,
  url: string,
  field: IssueField,
  values: ReadonlyArray<string>,
  /** `isFound` when an earlier try's change is there already, and `write` sends nothing. */
  { isFound, write }: { readonly isFound: boolean; readonly write: Effect.Effect<A, E, R> },
) => {
  if (isFound) return Effect.tap(write, () => writing.inbox.foundChange(url, field, values));
  return Effect.forEach(values, (value) => writing.inbox.noteChange(url, field, value), {
    discard: true,
  }).pipe(
    Effect.andThen(write),
    Effect.tapError((error) =>
      wasRefused(error, { whole: true })
        ? writing.inbox.settleChange(url, field, values, false)
        : Effect.void,
    ),
    Effect.tap(() => writing.inbox.settleChange(url, field, values, true)),
  );
};

export const addressOf = (
  each: IssueStep | PullRequestStep,
  results: ReadonlyMap<string, Schema.Json>,
) => ({
  project: each.project ?? "",
  url: resolve(each.type === "issue" ? each.issue : each.pullRequest, results).trim(),
});

/** What the service has now of what a step may have written. */
interface Seen {
  readonly service: string | undefined;
  /** The server whose numbers name what is seen; null when an address names it. */
  readonly server: string | null;
  /** The account signed in now, as the service names it; null when it does not say. */
  readonly viewer: string | null;
  /** Written by the step's account with the step's text, oldest first. */
  readonly ours: ReadonlyArray<string>;
  /** Something there may be what the step wrote, or some of it could not be read. */
  readonly doubtful: boolean;
}

interface Written {
  readonly id: string;
  readonly author: string | null;
  readonly text: string;
}

/**
 * A text without what markdown writes with: services keep the words and rewrite the marks around
 * them, so the text sent and the text read back are compared this way.
 */
const wordsOf = (text: string) =>
  text
    .normalize("NFC")
    .replace(/\\(?=[^\p{L}\p{N}\s])/gu, "")
    .replace(/[\s\\`*_~[\]()#<>+=|!:.-]+/gu, " ")
    .trim();

const sameText = (left: string, right: string) => {
  const words = wordsOf(left);
  return words === "" ? left.trim() === right.trim() : words === wordsOf(right);
};

/**
 * Which of `items` the step wrote as `writer`. Its account with another text, its text under
 * another name or no name at all could be its own too, changed by the service: doubtful.
 */
const seenOf = (
  items: ReadonlyArray<Written>,
  intent: Intent,
  writer: string | null,
  options: Pick<Seen, "service" | "server" | "viewer"> & { readonly whole: boolean },
): Seen => {
  const isOurs = (item: Written) =>
    writer !== null && item.author === writer && sameText(item.text, intent.body);
  return {
    service: options.service,
    server: options.server,
    viewer: options.viewer,
    ours: items.filter(isOurs).map((item) => item.id),
    doubtful:
      writer === null ||
      !options.whole ||
      items.some(
        (item) =>
          !isOurs(item) &&
          (item.author === null || item.author === writer || sameText(item.text, intent.body)),
      ),
  };
};

const serverOf = (url: string) => (URL.canParse(url) ? new URL(url).host : url);

/**
 * What came after the comment an intent noted, oldest first, and whether all of it was read. Once
 * that comment is gone, what the tracker dates from its time on: never an older twin of the text.
 */
const seenComments = (
  read: Pick<Seen, "service" | "viewer"> & {
    readonly url: string;
    readonly comments: ReadonlyArray<{
      readonly id: string;
      readonly createdAt: string;
      readonly url: string | null;
      readonly body: string;
      readonly author: { readonly login: string } | null;
    }>;
    /** Older comments were left out. */
    readonly cut: boolean;
    /** Any comment may have been left out. */
    readonly partial: boolean;
  },
  intent: Intent,
  writer: string | null,
): Seen => {
  const { comments, cut, partial, service, viewer } = read;
  const { after, afterAt } = intent;
  const at = after === null ? -1 : comments.findIndex((comment) => comment.id === after);
  const newer =
    after === null || at >= 0
      ? comments.slice(at + 1)
      : afterAt === null
        ? []
        : comments.filter((comment) => comment.createdAt >= afterAt);
  const oldest = comments[0]?.createdAt;
  const reached =
    at >= 0 ||
    (after === null
      ? !cut
      : afterAt !== null && (!cut || (oldest !== undefined && oldest < afterAt)));
  return seenOf(
    newer.map(({ author, body, id }) => ({ id, author: author?.login ?? null, text: body })),
    intent,
    writer,
    { service, server: serverOf(read.url), viewer, whole: reached && !partial },
  );
};

const issueComments = Effect.fnUntraced(function* (address: ReturnType<typeof addressOf>) {
  const forge = yield* WorkflowForge;
  const detail = yield* forge.issues.read(address);
  return {
    service: detail.tracker,
    viewer: detail.viewer,
    url: detail.url,
    comments: detail.comments,
    cut: detail.commentsCursor !== null,
    partial: detail.commentsUnavailable === true,
  };
});

const pullRequestComments = Effect.fnUntraced(function* (address: ReturnType<typeof addressOf>) {
  const forge = yield* WorkflowForge;
  const {
    comments,
    service,
    truncated,
    url = address.url,
    viewer,
  } = yield* forge.pullRequests.comments(address);
  const partial = truncated === true;
  return { service, viewer: viewer ?? null, url, comments, cut: partial, partial };
});

/** Stands for a last comment that could not be read: nothing then tells what came after it. */
const UNREAD = "unread";

/**
 * What a step that writes is about to write and as whom, with the last item the tracker had
 * before: noted before it writes, so a step tried again knows where to look for what it wrote.
 * Null for a step that writes nothing new.
 */
const intentOf = Effect.fnUntraced(function* (
  each: IssueStep | PullRequestStep,
  results: ReadonlyMap<string, Schema.Json>,
) {
  const forge = yield* WorkflowForge;
  const address = addressOf(each, results);
  if (each.action === "comment") {
    const isIssue = each.type === "issue";
    const read = yield* isIssue ? issueComments(address) : pullRequestComments(address);
    const last = read.comments.at(-1);
    const intent: Intent = {
      kind: isIssue ? "issueComment" : "pullRequestComment",
      target: read.url,
      body: resolve(each.body, results),
      after: last?.id ?? (read.partial ? UNREAD : null),
      afterAt: last?.createdAt ?? null,
    };
    return { intent, writer: read.viewer };
  }
  if (each.type === "issue" && each.action === "create") {
    const [newest] = yield* forge.issues.list({
      project: address.project,
      state: "all",
      sort: "created",
      limit: 1,
    });
    const intent: Intent = {
      kind: "issueCreate",
      target: address.project,
      body: resolve(each.issueTitle, results),
      after: newest?.url ?? null,
      afterAt: newest?.createdAt ?? null,
    };
    return { intent, writer: yield* accountOn(newest) };
  }
  return null;
});

/** The account signed in to the tracker of `issue`, as its issues name it; null when unknown. */
const accountOn = (issue: Issue | undefined) =>
  issue === undefined
    ? Effect.succeed(null)
    : Effect.flatMap(WorkflowForge, (forge) => forge.issues.read(issue)).pipe(
        Effect.map((detail) => detail.viewer),
        Effect.orElseSucceed(() => null),
      );

/**
 * Writes once. A try after the first takes back what an earlier one wrote, unless another step has
 * claimed it: two runs that write the same text each keep their own. When it cannot tell, it writes
 * nothing until the owner, who is asked to look, resumes the run. When they said it is there
 * already, it writes nothing and gives `isSaidDone`.
 */
const writeOnce = Effect.fnUntraced(function* <E extends StepError>(
  writing: Writing,
  step: string,
  look: (intent: Intent, writer: string | null) => Effect.Effect<Seen, E, WorkflowForge>,
  write: (intent: Intent) => Effect.Effect<string | null, E, WorkflowForge>,
) {
  const { inbox, runId } = writing;
  const { intent, tries, claimed, sending } = yield* inbox.attempt(runId, step);
  if (claimed !== null) return { item: claimed };
  if (sending.look === "done") return { item: null, isSaidDone: true as const };
  /** What is known of the last write sent; `at` is null once it is known not to be there. */
  let last = sending;
  let checkable = true;
  const claimOne = Effect.fnUntraced(function* (seen: Pick<Seen, "ours" | "server">) {
    for (const item of seen.ours) {
      if (yield* inbox.claim(runId, step, item, seen.server)) return item;
    }
    return null;
  });
  const item = yield* Effect.gen(function* () {
    let writer = last.writer;
    if (tries > 0 || writer === null) {
      const seen = yield* look(intent, writer);
      if (last.at !== null) {
        const earlier = yield* claimOne(seen);
        if (earlier !== null) return earlier;
        if (seen.doubtful && last.look !== "allowed") {
          checkable = false;
          return yield* stepFailure(
            "The service does not say for sure whether an earlier try went through, so nothing more was written.",
            {
              code: "unverified",
              ...(seen.service === undefined ? {} : { service: seen.service }),
            },
          );
        }
        last = { at: null, writer: seen.viewer, look: null };
      }
      writer = seen.viewer;
    }
    const before = last;
    last = yield* inbox.sent(runId, step, writer);
    const written = yield* Effect.tapError(write(intent), (error) => {
      if (!wasRefused(error, { whole: intent.kind !== "issueCreate" })) return Effect.void;
      last = before;
      return inbox.setSending(runId, step, before);
    });
    if (written !== null && (yield* inbox.claim(runId, step, written, null))) return written;
    // Written without its address: ours is the first of the same no step has yet. The service said
    // it was written, so a read that fails now undoes nothing.
    const readBack = yield* look(intent, writer).pipe(
      Effect.orElseSucceed(() => ({ ours: [], server: null })),
    );
    return (yield* claimOne(readBack)) ?? written;
  }).pipe(
    Effect.catch(
      Effect.fnUntraced(function* (error) {
        if (last.at === null) return yield* error;
        checkable = checkable && last.writer !== null && last.look === null;
        if (!checkable) yield* inbox.setSending(runId, step, { ...last, look: "asked" });
        return yield* unsureWrite(error, {
          checkable,
          skippable: intent.kind !== "issueCreate",
        });
      }),
    ),
  );
  return { item };
});

/**
 * Makes a change that is the same made twice, such as a state or a merge. A try after one that
 * heard no answer first looks whether it `isMade`, null when reading does not show it; `change` is
 * given how to send its write, which does nothing then, and whether that is so.
 */
const changeOnce = Effect.fnUntraced(function* <E extends StepError, A, R>(
  writing: Writing,
  step: string,
  target: string,
  isMade: Effect.Effect<boolean | null, E, R>,
  change: (
    send: <F extends StepError, S>(
      write: Effect.Effect<void, F, S>,
    ) => Effect.Effect<void, F | AutomationStorageError, S>,
    isFound: boolean,
  ) => Effect.Effect<A, E | AutomationStorageError, R>,
) {
  const { automationId, inbox, runId } = writing;
  yield* inbox.intend({
    runId,
    step,
    automationId,
    intent: { kind: "change", target, body: "", after: null, afterAt: null },
  });
  const { sending } = yield* inbox.attempt(runId, step);
  let last = sending;
  const putBack = (known: Sending) =>
    Effect.suspend(() => {
      last = known;
      return inbox.setSending(runId, step, known);
    });
  return yield* Effect.gen(function* () {
    const made = last.at !== null && (yield* isMade);
    if (last.at !== null && made === false) {
      yield* putBack({ at: null, writer: null, look: null });
    }
    return yield* change(
      (write) =>
        made === true
          ? Effect.void
          : Effect.gen(function* () {
              const before = last;
              last = yield* inbox.sent(runId, step);
              yield* Effect.tapError(write, (error) =>
                wasRefused(error, { whole: true }) ? putBack(before) : Effect.void,
              );
            }),
      made === true,
    );
  }).pipe(
    Effect.mapError((error) =>
      last.at === null ? error : unsureWrite(error, { checkable: true }),
    ),
  );
});

const sameSet = (left: ReadonlySet<string>, right: ReadonlySet<string>) =>
  left.size === right.size && [...left].every((each) => right.has(each));

/** How many of a project's newest issues are read to find the one a step filed. */
const ISSUES_LOOKED_AT = 50;

/** Whether infos left empty leave a step nothing to write: it then writes nothing. */
export const writesNothing = (
  each: IssueStep | PullRequestStep,
  results: ReadonlyMap<string, Schema.Json>,
) => {
  const written =
    each.action === "comment"
      ? each.body
      : each.type === "issue" && each.action === "create"
        ? each.issueTitle
        : each.type === "issue" && each.action === "replaceAssignees"
          ? each.assignee
          : undefined;
  return written !== undefined && resolve(written, results).trim() === "";
};

/** Looks for what a step wrote among the comments `read` gives, and keeps the address of each. */
const lookAmong = <E, R>(read: Effect.Effect<Parameters<typeof seenComments>[0], E, R>) => {
  const addresses = new Map<string, string | null>();
  const look = (intent: Intent, writer: string | null) =>
    Effect.map(read, (found) => {
      for (const { id, url } of found.comments) addresses.set(id, url);
      return seenComments(found, intent, writer);
    });
  return { look, addresses };
};

/** What a step that commented gives: with the comment's own address, where the tracker says it. */
const commentedAt = (
  { item, isSaidDone }: { readonly item: string | null; readonly isSaidDone?: true },
  addresses: ReadonlyMap<string, string | null>,
) => {
  const url = item === null ? null : (addresses.get(item) ?? null);
  return {
    commented: true,
    ...(url === null ? {} : { url }),
    ...(isSaidDone === true ? { isSaidDone } : {}),
  };
};

const issueAction = Effect.fnUntraced(function* (each: IssueStep, writing: Writing) {
  const { results } = writing;
  const forge = yield* WorkflowForge;
  const address = addressOf(each, results);
  const project = address.project;
  switch (each.action) {
    case "read":
      return jsonOfDetail(yield* forge.issues.read(address));
    case "comment": {
      const { look, addresses } = lookAmong(issueComments(address));
      const posted = yield* writeOnce(writing, each.id, look, (intent) =>
        Effect.as(forge.issues.comment(address, intent.body), null),
      );
      return commentedAt(posted, addresses);
    }
    case "setState": {
      const state = each.state ?? "";
      const isMade = Effect.map(
        forge.issues.read(address),
        (detail) => detail.state.name === state,
      );
      yield* changeOnce(
        writing,
        each.id,
        address.url,
        isMade,
        Effect.fnUntraced(function* (send, isFound) {
          const detail = yield* forge.issues.read(address);
          const target = detail.states.find((known) => known.name === state);
          if (target === undefined) {
            return yield* stepFailure(
              `The state "${state}" no longer exists for ${detail.displayKey}. Its states are ${detail.states.map((known) => known.name).join(", ")}.`,
              { code: "missingState", service: detail.tracker, name: state },
            );
          }
          // Unread, whether the tracker names its states is not known: the change is noted both
          // ways.
          const names = yield* forge.issues.stateNames(project).pipe(
            Effect.map((known) => [known !== null]),
            Effect.orElseSucceed(() => [true, false]),
          );
          yield* ownChange(
            writing,
            detail.url,
            "state",
            [...new Set(names.map((each) => changeValue("state", target, each, detail.tracker)))],
            { isFound, write: send(forge.issues.setState(address, state)) },
          );
        }),
      );
      return { state };
    }
    case "setPriority": {
      const { priority } = each;
      if (
        priority === "none" ||
        priority === "urgent" ||
        priority === "high" ||
        priority === "medium" ||
        priority === "low"
      ) {
        // No service gives an issue's priority back.
        yield* changeOnce(writing, each.id, address.url, Effect.succeed(null), (send) =>
          send(forge.issues.update(address, { priority })),
        );
      }
      return { priority: priority ?? null };
    }
    case "replaceLabels": {
      const labels = each.labels ?? [];
      const keysOf = (names: ReadonlyArray<string>, tracker: string) =>
        new Set(names.map((name) => changeValue("label", name, false, tracker)));
      const isMade = Effect.map(forge.issues.read(address), (detail) =>
        sameSet(
          keysOf(
            detail.labels.map((label) => label.name),
            detail.tracker,
          ),
          keysOf(labels, detail.tracker),
        ),
      );
      yield* changeOnce(
        writing,
        each.id,
        address.url,
        isMade,
        Effect.fnUntraced(function* (send, isFound) {
          const detail = yield* forge.issues.read(address);
          const carried = keysOf(
            detail.labels.map((label) => label.name),
            detail.tracker,
          );
          // Only a label it adds is its change: one already there was put by someone else.
          yield* ownChange(
            writing,
            detail.url,
            "label",
            [...keysOf(labels, detail.tracker)].filter((label) => !carried.has(label)),
            { isFound, write: send(forge.issues.update(address, { labels })) },
          );
        }),
      );
      return { labels: [...labels] };
    }
    case "replaceAssignees": {
      const assignee = resolve(each.assignee, results).trim();
      // A login's case never matters, whatever the tracker.
      const key = (login: string) => changeValue("assignee", login, false, "");
      const isMade = Effect.map(forge.issues.read(address), (detail) =>
        sameSet(new Set(detail.assignees.map(({ login }) => key(login))), new Set([key(assignee)])),
      );
      yield* changeOnce(writing, each.id, address.url, isMade, (send, isFound) =>
        ownChange(writing, address.url, "assignee", [key(assignee)], {
          isFound,
          write: send(forge.issues.update(address, { assignees: [assignee] })),
        }),
      );
      return { assignee };
    }
    case "create": {
      const body = resolve(each.body, results);
      // Newer than the intent's last issue, with its title, filed by the account that sent it.
      const look = Effect.fnUntraced(function* (intent: Intent, writer: string | null) {
        const sources = yield* forge.issues.sourcePage({
          project,
          state: "all",
          sort: "created",
          limit: ISSUES_LOOKED_AT,
        });
        const silent = sources.find((source) => source.state === "down");
        if (silent !== undefined) {
          return yield* new WorkflowForgeError({
            reason: "The project's issues could not all be listed.",
            trouble: "unavailable",
            service: silent.name,
          });
        }
        const listed = sources
          .flatMap((source) => source.entries)
          .toSorted((left, right) => right.createdAt.localeCompare(left.createdAt));
        // Newest first: what came after the one it noted, or, once that one is gone, after its date.
        const at = listed.findIndex((issue) => issue.url === intent.after);
        const afterAt = intent.afterAt;
        const newer =
          intent.after === null
            ? listed
            : at >= 0
              ? listed.slice(0, at)
              : afterAt === null
                ? []
                : listed.filter((issue) => issue.createdAt >= afterAt);
        const oldest = listed.at(-1);
        const whole =
          at >= 0 ||
          listed.length < ISSUES_LOOKED_AT ||
          (afterAt !== null && oldest !== undefined && oldest.createdAt < afterAt);
        const titled: Array<Written> = [];
        let viewer: string | null | undefined;
        for (const issue of newer) {
          // A title is kept as written: another one is another issue.
          if (!sameText(issue.title, intent.body)) continue;
          const detail = yield* forge.issues.read(issue);
          viewer = detail.viewer;
          titled.push({ id: issue.url, author: detail.author?.login ?? null, text: issue.title });
        }
        return seenOf(titled, intent, writer, {
          service: listed[0]?.tracker,
          server: null,
          viewer: viewer === undefined ? yield* accountOn(listed[0]) : viewer,
          whole: whole && (intent.after === null || at >= 0 || afterAt !== null),
        });
      });
      // What a run creates is claimed by its step, and starts no automation.
      const { item: url } = yield* writeOnce(writing, each.id, look, (intent) =>
        Effect.map(
          forge.issues.create({
            project,
            title: intent.body,
            ...(body.trim() === "" ? {} : { body }),
          }),
          (created) => created.url,
        ),
      );
      return { url };
    }
    default:
      return yield* stepFailure(`"${each.action ?? ""}" needs a newer version of Yunoo.`, {
        code: "unsupported",
      });
  }
});

/** A commit as the host names it: hexadecimal, and long enough to name one commit. */
const isCommit = (sha: string) => /^[0-9a-f]{7,64}$/i.test(sha);

/** The commit the latest approved approval of this run showed for a merge step, if one did. */
const approvedHead = (writing: Writing, mergeStep: string) => {
  let head: string | undefined;
  for (const [step, result] of writing.results) {
    if (!writing.approvals.has(step) || lookup(result, ["approved"]) !== true) continue;
    const pinned = lookup(result, ["heads", mergeStep]);
    if (typeof pinned === "string") head = pinned;
  }
  return head;
};

const sameCommit = (left: string, right: string) =>
  left.toLowerCase().startsWith(right.toLowerCase()) ||
  right.toLowerCase().startsWith(left.toLowerCase());

const pullRequestAction = Effect.fnUntraced(function* (each: PullRequestStep, writing: Writing) {
  const forge = yield* WorkflowForge;
  const address = addressOf(each, writing.results);
  switch (each.action) {
    case "read":
      return jsonOfDetail(yield* forge.pullRequests.read(address));
    case "comment": {
      const { look, addresses } = lookAmong(pullRequestComments(address));
      const posted = yield* writeOnce(writing, each.id, look, (intent) =>
        Effect.as(forge.pullRequests.comment(address, intent.body), null),
      );
      return commentedAt(posted, addresses);
    }
    case "label": {
      const labels = each.labels ?? [];
      const isMade = Effect.map(forge.pullRequests.read(address), (detail) => {
        const carried = new Set(detail.labels.map((label) => label.name.toLowerCase()));
        return labels.every((label) => carried.has(label.toLowerCase()));
      });
      yield* changeOnce(writing, each.id, address.url, isMade, (send) =>
        send(forge.pullRequests.label(address, labels)),
      );
      return { labels: [...labels] };
    }
    case "merge": {
      // Only the commit the owner approved: a push since asks them again.
      const expected = approvedHead(writing, each.id);
      if (expected === undefined || !isCommit(expected)) {
        return yield* stepFailure(
          "No approval before this step showed which commit to merge, so nothing was merged.",
          { code: "notApproved" },
        );
      }
      const isApproved = (headSha: string | undefined) =>
        headSha === undefined || sameCommit(headSha, expected);
      const isMade = Effect.map(
        forge.pullRequests.read(address),
        (detail) => detail.state === "merged" && isApproved(detail.headSha),
      );
      yield* changeOnce(
        writing,
        each.id,
        address.url,
        isMade,
        Effect.fnUntraced(function* (send) {
          const detail = yield* forge.pullRequests.read(address);
          if (!isApproved(detail.headSha)) {
            return yield* stepFailure(
              `New commits reached ${detail.url} after it was approved at ${expected.slice(0, 7)}, so nothing was merged.`,
              { code: "newCommits", name: expected.slice(0, 7) },
            );
          }
          if (detail.state === "merged") return;
          const method = each.mergeMethod;
          yield* send(
            forge.pullRequests.act(address, "merge", {
              expectedHeadSha: expected,
              ...(method === "merge" || method === "squash" || method === "rebase"
                ? { mergeMethod: method }
                : {}),
            }),
          );
        }),
      );
      return { merged: true, headSha: expected };
    }
    default:
      return yield* stepFailure(`"${each.action ?? ""}" needs a newer version of Yunoo.`, {
        code: "unsupported",
      });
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

/** The text a step was going to write, for the owner to have when it could not. */
const writtenBy = (each: AutomationStep, results: ReadonlyMap<string, Schema.Json>) => {
  switch (each.type) {
    case "notify":
      return resolve(each.message, results);
    case "approval":
      return resolve(each.question, results);
    case "issue":
    case "pullRequest":
      if (each.action === "comment") return resolve(each.body, results);
      return each.type === "issue" && each.action === "create"
        ? [resolve(each.issueTitle, results), resolve(each.body, results)]
            .filter((part) => part.trim() !== "")
            .join("\n\n")
        : "";
    default:
      return "";
  }
};

/** A bot step's bot, as the inbox finds it. */
const botOf = (each: Extract<AutomationStep, { readonly type: "bot" }>) => ({
  id: each.bot ?? "",
  ...(each.environment === undefined ? {} : { environment: each.environment }),
});

/** Whether a step changes an issue that is already there. */
const changesIssue = (each: AutomationStep): each is IssueStep =>
  each.type === "issue" && each.action !== "read" && each.action !== "create";

/** What a step does to its issue, as far as it is known now; null when it changes nothing. */
const changeOf = (
  each: IssueStep,
  results: ReadonlyMap<string, Schema.Json>,
): AutomationInboxChange | null => {
  const action = each.action ?? "";
  switch (action) {
    case "comment":
      if (!isReady(each.body, results)) return { action, unsure: true };
      return writesNothing(each, results) ? null : { action };
    case "replaceAssignees":
      if (!isReady(each.assignee, results)) return { action, unsure: true };
      return writesNothing(each, results)
        ? null
        : { action, value: resolve(each.assignee, results).trim() };
    case "setState":
      return { action, value: each.state ?? "" };
    case "setPriority":
      return each.priority === undefined ? null : { action, value: each.priority };
    case "replaceLabels":
      return { action, value: (each.labels ?? []).join(", ") };
    default:
      return null;
  }
};

/** How long the issues an approval changes may take to read: past it, the question is asked. */
const ISSUES_WITHIN = "5 seconds";

/**
 * The issues these steps change, with what each does to it. `unknown` when one of them names an
 * issue nothing gives yet, or one that cannot be read: a tracker that is down holds up no question.
 */
const issuesChanged = Effect.fnUntraced(function* (
  changing: ReadonlyArray<IssueStep>,
  results: ReadonlyMap<string, Schema.Json>,
) {
  const forge = yield* WorkflowForge;
  const made = changing.flatMap((each) => {
    const change = changeOf(each, results);
    if (change === null) return [];
    const address = isReady(each.issue, results) ? addressOf(each, results) : null;
    return [{ change, address, key: JSON.stringify(address) }];
  });
  const addresses = new Map(
    made.flatMap(({ address, key }) => (address === null ? [] : [[key, address] as const])),
  );
  const details = new Map(
    yield* Effect.forEach(
      addresses,
      ([key, address]) =>
        forge.issues.read(address).pipe(
          Effect.timeoutOption(ISSUES_WITHIN),
          Effect.orElseSucceed(() => Option.none()),
          Effect.map((detail) => [key, detail] as const),
        ),
      { concurrency: "unbounded" },
    ),
  );
  const issues = new Map<string, AutomationInboxIssue>();
  let unknown = false;
  for (const { change, key } of made) {
    const detail = Option.flatten(Option.fromUndefinedOr(details.get(key)));
    if (Option.isNone(detail)) {
      unknown = true;
      continue;
    }
    const { tracker, displayKey: name, title, url } = detail.value;
    const changes = [...(issues.get(url)?.changes ?? []), change];
    issues.set(url, { tracker, name, title, url, changes });
  }
  return { issues: [...issues.values()], unknown };
});

interface Outcome {
  readonly result: Schema.Json;
  readonly branch?: "yes" | "no";
}

/** An approval nobody can answer any more leaves the inbox's "For you", whatever the version. */
export const closesRequests =
  (inbox: AutomationInbox["Service"]) => (_payload: unknown, end: Pick<RunEnd, "id">) =>
    inbox
      .closeRun(end.id)
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("An ended run's requests were not closed", error),
        ),
      );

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
  const approvals = new Set(
    graph.steps.filter((each) => each.type === "approval").map((each) => each.id),
  );
  /** The steps a path from `from` reaches. */
  const reachedFrom = (from: string) => {
    const reached = new Set<string>();
    const queue = [from];
    for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
      for (const link of graph.links) {
        if (link.from !== at || reached.has(link.to)) continue;
        reached.add(link.to);
        queue.push(link.to);
      }
    }
    return graph.steps.filter((each) => reached.has(each.id));
  };
  const mergesAfter = (from: string) =>
    reachedFrom(from).filter(
      (each): each is Extract<AutomationStep, { readonly type: "pullRequest" }> =>
        each.type === "pullRequest" && each.action === "merge",
    );
  /**
   * The steps that change an issue once `approval` is given: `sure` run whatever comes, `maybe`
   * wait on a condition or on another approval first.
   */
  const issueStepsAfter = (approval: string) => {
    const sure: Array<IssueStep> = [];
    let at = next(approval, "yes");
    while (at !== undefined) {
      const each = steps.get(at);
      if (each?.type === "condition" || each?.type === "approval") {
        return { sure, maybe: reachedFrom(at).filter(changesIssue) };
      }
      if (each !== undefined && changesIssue(each)) sure.push(each);
      at = next(at);
    }
    return { sure, maybe: [] };
  };
  /** The bots and the workflows any path from `approval` reaches once it is given. */
  const workersAfter = (approval: string) => {
    const first = next(approval, "yes");
    if (first === undefined) return {};
    const reached = [steps.get(first), ...reachedFrom(first)];
    const bots = new Map(
      reached.flatMap((each) => {
        if (each?.type !== "bot") return [];
        const bot = botOf(each);
        return [[JSON.stringify(bot), bot] as const];
      }),
    );
    const workflows = new Set(
      reached.flatMap((each) => (each?.type === "workflow" ? [each.workflow ?? ""] : [])),
    );
    return {
      ...(bots.size === 0 ? {} : { botsAfter: [...bots.values()] }),
      ...(workflows.size === 0 ? {} : { workflowsAfter: [...workflows] }),
    };
  };
  /** The last bot that worked in this run. */
  const lastBot = (results: ReadonlyMap<string, Schema.Json>) => {
    const bot = [...results.keys()]
      .map((id) => steps.get(id))
      .findLast((each) => each?.type === "bot");
    if (bot?.type !== "bot" || bot.bot === undefined) return {};
    return { bot: botOf(bot) };
  };

  const run = (
    each: AutomationStep,
    results: ReadonlyMap<string, Schema.Json>,
    runId: string,
  ): Effect.Effect<Outcome, never, InRun> => {
    const explain = explained(each, () => writtenBy(each, results));
    switch (each.type) {
      case "condition":
        return step(
          each.id,
          { returns: Schema.Literals(["yes", "no"]) },
          explain(Effect.suspend(() => decide(each, results))),
        ).pipe(Effect.map((answer) => ({ result: answer, branch: answer })));
      case "wait":
        // The engine starts its timers over when it starts again, so the time to wake is kept
        // apart and the automations' sweep ends the wait once it is past, restarts or not.
        return Effect.gen(function* () {
          yield* step(
            `${each.id}/until`,
            { returns: Schema.String },
            explain(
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
            .put({
              automationId: input.id,
              runId,
              step: each.id,
              entry: { kind: "message", text, ...aboutOf(results) },
            })
            .pipe(Effect.as({ text }), explain),
        ).pipe(Effect.map((result) => ({ result })));
      }
      case "approval":
        return Effect.gen(function* () {
          const question = resolve(each.question, results);
          // The merges it lets happen, each at the commit the owner sees: only that one merges.
          const pins = yield* step(
            `${each.id}/pins`,
            { returns: Schema.Array(PinnedMerge) },
            explain(Effect.suspend(() => pinMerges(mergesAfter(each.id), results))),
          );
          yield* step(
            `${each.id}/open`,
            { returns: Schema.Null },
            Effect.gen(function* () {
              const after = issueStepsAfter(each.id);
              const { issues, unknown } = yield* issuesChanged(after.sure, results);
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
                  parts: partsOf(graph, each.question ?? [], (part) => resolve([part], results)),
                  approveLabel: each.approveLabel ?? "",
                  refuseLabel: each.refuseLabel ?? "",
                  deadline,
                  ...(pins.length === 0
                    ? {}
                    : { merges: pins.map(({ url, name, headSha }) => ({ url, name, headSha })) }),
                  ...aboutOf(results),
                  ...lastBot(results),
                  ...(issues.length === 0 ? {} : { issues }),
                  ...(unknown || after.maybe.length > 0 ? { mayChangeMore: true } : {}),
                  ...workersAfter(each.id),
                },
              });
              return null;
            }).pipe(explain),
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
            inbox.close(runId, each.id, outcome).pipe(Effect.as(null), explain),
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
              stepFailure(
                `No workflow "${name}" runs on this server. Turn Workflows on in Labs, or add its file.`,
                { code: "missingWorkflow", name },
              ),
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
          if (writesNothing(each, results)) {
            const result = yield* step(
              each.id,
              { returns: Schema.Json },
              Effect.succeed({ empty: true }),
            );
            return { result };
          }
          // Noted before the step writes, so a step tried again finds what it wrote itself.
          yield* step(
            `${each.id}/intent`,
            { returns: Schema.Null },
            Effect.gen(function* () {
              const about = yield* intentOf(each, results);
              if (about !== null) {
                yield* inbox.intend({ runId, step: each.id, automationId: input.id, ...about });
              }
              return null;
            }).pipe(explain),
          );
          const writing = { results, automationId: input.id, runId, inbox, approvals };
          const result = yield* step(
            each.id,
            { returns: Schema.Json },
            explain(
              Effect.suspend(() =>
                each.type === "issue"
                  ? issueAction(each, writing)
                  : pullRequestAction(each, writing),
              ),
            ),
          );
          return { result };
        });
      case "bot":
        return Effect.gen(function* () {
          const agents = yield* WorkflowAgents;
          const { secrets } = yield* RunContext;
          const bot = each.bot ?? "";
          // Started by an issue, a pull request or a call, a stranger may have written what it reads:
          // the bot asks before it acts unless the step gives it more, up to its own rights.
          const runtimeMode =
            each.runtimeMode ??
            (trigger?.type === "issueOpened" ||
            trigger?.type === "issueChanged" ||
            trigger?.type === "pullRequestOpened" ||
            trigger?.type === "webhook"
              ? "approval-required"
              : undefined);
          const done = yield* agent(each.id, {
            brief: botBrief(each.brief, results),
            returns: answersOf(each.answers ?? []),
            bot,
            title: each.title.trim() === "" ? input.name : each.title,
            timeout: durationOf(each.timeout ?? { amount: 1, unit: "hours" }),
            ...(each.project === undefined ? {} : { project: each.project }),
            ...(each.environment === undefined ? {} : { environment: each.environment }),
            ...(runtimeMode === "approval-required" ||
            runtimeMode === "auto-accept-edits" ||
            runtimeMode === "auto" ||
            runtimeMode === "full-access"
              ? { runtimeMode }
              : {}),
          });
          const { uses: said, ...answers } = done.value;
          // Counted from the thread; the bot only gives the sentence.
          const result = yield* step(
            `${each.id}/uses`,
            { returns: AutomationBotResult },
            (done.usage === undefined
              ? agents.uses(done.thread, bot)
              : Effect.succeed(done.usage)
            ).pipe(
              Effect.zip(secrets),
              Effect.map(([usage, mask]) => ({
                answers: Object.fromEntries(
                  Object.entries(answers).map(([key, value]) => [
                    key,
                    Option.getOrNull(jsonOf(value)),
                  ]),
                ),
                used: usage.used.map((use) => ({
                  ...use,
                  why: mask.text(whyOf(said, use)).replaceAll(/\s+/g, " ").trim().slice(0, WHY_MAX),
                })),
                unused: usage.unused,
                threadId: done.thread.threadId,
                ...(done.thread.environment === undefined
                  ? {}
                  : { environmentId: done.thread.environment }),
              })),
            ),
          );
          return { result };
        });
      case "unsupported":
        return step(
          each.id,
          { returns: Schema.Null },
          Effect.fail(
            stepFailure(`Step "${each.id}" needs a newer version of Yunoo.`, {
              code: "unsupported",
            }),
          ),
        ).pipe(Effect.as({ result: null }));
    }
  };

  const trigger = graph.trigger;
  const definition = workflow(
    workflowName(input.id),
    {
      version: input.version,
      // A run started by hand or at a time gives its trigger; one started by an issue or a pull
      // request is that item.
      payload: Schema.Union([AutomationRunInput, Schema.Record(Schema.String, Schema.Json)]),
      // Many items at once never open as many bot threads: the rest wait their turn.
      ...(whileRunning !== "parallel"
        ? { concurrency: 1 }
        : graph.steps.some((each) => each.type === "bot")
          ? { concurrency: BOT_RUNS_AT_ONCE }
          : {}),
      onEnd: closesRequests(inbox),
    },
    Effect.fn(function* (payload, current) {
      const fired = firedOf(payload);
      const mismatch = trigger === null ? null : filterMismatch(trigger, fired);
      if (mismatch !== null) return yield* skip(mismatch.reason);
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
  return {
    ...definition,
    // Its own tries come first: the owner hears of a failure once only they can do something.
    onPause: (payload: AutomationRunInput | Fired, pause) => {
      if (pause.resumes) return Effect.void;
      const item = itemOf(firedOf(payload));
      const failed = pause.step.split("/", 1)[0] ?? pause.step;
      return inbox
        .runFailed({
          automationId: input.id,
          runId: pause.id,
          step: failed,
          stepTitle: steps.get(failed)?.title ?? "",
          tries: pause.tries,
          failure: pause.failure ?? { code: "failed" },
          ...(item === null ? {} : { about: item }),
        })
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning("The owner was not told of a run that failed", error),
          ),
        );
    },
    onResume: (runId, options) =>
      inbox
        .runGoesOn(runId, options)
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning("A resumed run's message was not put away", error),
          ),
        ),
  };
};
