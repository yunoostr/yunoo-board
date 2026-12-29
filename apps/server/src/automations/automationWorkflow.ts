// A published version of an automation, run by the workflow engine: each step is journaled under
// its id, so a run that resumes after a restart walks the graph again on what was stored.
import {
  type AutomationBotAnswer,
  AutomationBotResult,
  type AutomationDuration,
  type AutomationGraph,
  type AutomationId,
  AutomationRunInput,
  type AutomationStep,
  type AutomationStepValues,
  type AutomationStorageError,
  type AutomationValue,
  type AutomationTrigger,
  type AutomationWhileRunning,
  isAutomationReferencePart,
  isAutomationStartedByOthers,
  isAutomationTextPart,
  AutomationPromptResult,
  BotId,
  ThreadId,
  TRIGGER_BODY,
  usesTriggerBody,
  whileRunningOf,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { stored } from "../workflows/storageWait.ts";
import {
  invoke,
  type InRun,
  RunContext,
  type RunEnd,
  skip,
  step,
  stepLookingAgain,
  stepOrStop,
  title,
  wait,
  wholeText,
  workflow,
  type WorkflowDefinition,
  type WorkflowStop,
} from "../workflows/workflow.ts";
import { agent, ask } from "../workflows/workflowAgent.ts";
import { WorkflowAgents } from "../workflows/WorkflowAgents.ts";
import { type Issue, WorkflowForge, WorkflowForgeError } from "../workflows/WorkflowForge.ts";
import { partsOf } from "./askedQuestion.ts";
import {
  aheadOf,
  approvedHead,
  areLabels,
  assigneeKey,
  botOf,
  carriesLabels,
  isCommit,
  isOnlyAssignee,
  labelKeysOf,
  PinnedMerge,
  pinMerges,
  sameCommit,
} from "./automationAhead.ts";
import {
  type AutomationInbox,
  changeValue,
  type Intent,
  type IssueField,
  type Sending,
} from "./AutomationInbox.ts";
import { workflowName } from "./Automations.ts";
import type { AutomationTasks } from "./AutomationTasks.ts";
import { kindOf } from "./automationTry.ts";
import {
  addressOf,
  decide,
  filterMismatch,
  type Fired,
  itemOf,
  type IssueStep,
  jsonOf,
  jsonOfDetail,
  lookup,
  payloadOf,
  type PullRequestStep,
  resolve,
  textOf,
  writesNothing,
} from "./automationValues.ts";
import { DATA_NOTE, RESULT_NOTE, escaped } from "./botBriefText.ts";
import {
  explained,
  isFixable,
  MISSING_AT_FIRST,
  type StepError,
  stepFailure,
  unsureWrite,
  wasRefused,
} from "./stepFailures.ts";
import { payloadFailure } from "./workflowPayload.ts";

const durationOf = (duration: AutomationDuration): Duration.Duration =>
  duration.unit === "days"
    ? Duration.days(duration.amount)
    : duration.unit === "hours"
      ? Duration.hours(duration.amount)
      : Duration.minutes(duration.amount);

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

const isRunInput = Schema.is(AutomationRunInput);

/** What started a run, whether its input is a trigger's or the item itself. */
const firedOf = (payload: AutomationRunInput | Fired): Fired =>
  isRunInput(payload) ? payload.trigger : payload;

const isFilledIn = Schema.is(
  Schema.Struct({ prompt: Schema.String, promptBy: Schema.optionalKey(BotId) }),
);
/** The prompt of a task as its scheduler filled it in with a call, and the bot that wrote it. */
const filledInOf = (fired: Schema.Json | undefined) => (isFilledIn(fired) ? fired : undefined);

/** What a step that writes to a tracker knows of its run. */
interface Writing {
  readonly results: ReadonlyMap<string, Schema.Json>;
  readonly automationId: AutomationId;
  readonly runId: string;
  readonly inbox: AutomationInbox["Service"];
  /**
   * What the step's own writes are noted under: its id, and another for each time a person corrects
   * it, as what it wrote before says nothing of what it writes now.
   */
  readonly key: string;
  /** The approval steps of the graph: only their results say which commit may merge. */
  readonly approvals: ReadonlySet<string>;
}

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
  look: (intent: Intent, writer: string | null) => Effect.Effect<Seen, E, WorkflowForge>,
  write: (intent: Intent) => Effect.Effect<string | null, E, WorkflowForge>,
) {
  const { inbox, key: step, runId } = writing;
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
  target: string,
  isMade: Effect.Effect<boolean | null, E, R>,
  change: (
    send: <F extends StepError, S>(
      write: Effect.Effect<void, F, S>,
    ) => Effect.Effect<void, F | AutomationStorageError, S>,
    isFound: boolean,
  ) => Effect.Effect<A, E | AutomationStorageError, R>,
) {
  const { automationId, inbox, key: step, runId } = writing;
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

/** How many of a project's newest issues are read to find the one a step filed. */
const ISSUES_LOOKED_AT = 50;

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
      const posted = yield* writeOnce(writing, look, (intent) =>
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
        yield* changeOnce(writing, address.url, Effect.succeed(null), (send) =>
          send(forge.issues.update(address, { priority })),
        );
      }
      return { priority: priority ?? null };
    }
    case "replaceLabels": {
      const labels = each.labels ?? [];
      const isMade = Effect.map(forge.issues.read(address), (detail) =>
        areLabels(
          detail.labels.map((label) => label.name),
          labels,
          detail.tracker,
        ),
      );
      yield* changeOnce(
        writing,
        address.url,
        isMade,
        Effect.fnUntraced(function* (send, isFound) {
          const detail = yield* forge.issues.read(address);
          const carried = labelKeysOf(
            detail.labels.map((label) => label.name),
            detail.tracker,
          );
          // Only a label it adds is its change: one already there was put by someone else.
          yield* ownChange(
            writing,
            detail.url,
            "label",
            [...labelKeysOf(labels, detail.tracker)].filter((label) => !carried.has(label)),
            { isFound, write: send(forge.issues.update(address, { labels })) },
          );
        }),
      );
      return { labels: [...labels] };
    }
    case "replaceAssignees": {
      const assignee = resolve(each.assignee, results).trim();
      const isMade = Effect.map(forge.issues.read(address), (detail) =>
        isOnlyAssignee(
          detail.assignees.map(({ login }) => login),
          assignee,
        ),
      );
      yield* changeOnce(writing, address.url, isMade, (send, isFound) =>
        ownChange(writing, address.url, "assignee", [assigneeKey(assignee)], {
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
      const { item: url } = yield* writeOnce(writing, look, (intent) =>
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

const pullRequestAction = Effect.fnUntraced(function* (each: PullRequestStep, writing: Writing) {
  const forge = yield* WorkflowForge;
  const address = addressOf(each, writing.results);
  switch (each.action) {
    case "read":
      return jsonOfDetail(yield* forge.pullRequests.read(address));
    case "comment": {
      const { look, addresses } = lookAmong(pullRequestComments(address));
      const posted = yield* writeOnce(writing, look, (intent) =>
        Effect.as(forge.pullRequests.comment(address, intent.body), null),
      );
      return commentedAt(posted, addresses);
    }
    case "label": {
      const labels = each.labels ?? [];
      const isMade = Effect.map(forge.pullRequests.read(address), (detail) =>
        carriesLabels(
          detail.labels.map((label) => label.name),
          labels,
        ),
      );
      yield* changeOnce(writing, address.url, isMade, (send) =>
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

const asText = (text: string): AutomationValue => [{ text }];

/** What a step is to write, its infos filled in, as a person may correct it. */
const valuesOf = (
  each: IssueStep | PullRequestStep,
  results: ReadonlyMap<string, Schema.Json>,
): AutomationStepValues => {
  const item = { item: addressOf(each, results).url };
  switch (each.action) {
    case "comment":
      return { ...item, body: resolve(each.body, results) };
    case "create":
      return each.type === "issue"
        ? { issueTitle: resolve(each.issueTitle, results), body: resolve(each.body, results) }
        : {};
    case "setState":
      return each.type === "issue" ? { ...item, state: each.state ?? "" } : {};
    case "setPriority":
      return each.type === "issue" ? { ...item, priority: each.priority ?? "" } : {};
    case "replaceLabels":
    case "label":
      return { ...item, labels: each.labels ?? [] };
    case "replaceAssignees":
      return each.type === "issue"
        ? { ...item, assignee: resolve(each.assignee, results).trim() }
        : {};
    default:
      return item;
  }
};

/** A step with what a person corrected of it in place of its own settings. */
export const withFix = <Step extends IssueStep | PullRequestStep>(
  each: Step,
  { item, body, issueTitle, state, priority, labels, assignee }: AutomationStepValues,
): Step => ({
  ...each,
  ...(item === undefined ? {} : { [each.type]: asText(item) }),
  ...(body === undefined ? {} : { body: asText(body) }),
  ...(labels === undefined ? {} : { labels }),
  ...(each.type === "issue"
    ? {
        ...(issueTitle === undefined ? {} : { issueTitle: asText(issueTitle) }),
        ...(state === undefined ? {} : { state }),
        ...(priority === undefined ? {} : { priority }),
        ...(assignee === undefined ? {} : { assignee: asText(assignee) }),
      }
    : {}),
});

/** Whether the run started `workflow` at its step `stepId`, by the names `invoke` gives. */
const isStarted = Effect.fnUntraced(function* (workflow: string, stepId: string) {
  const { runId, store } = yield* RunContext;
  if ((yield* store.runByKey(workflow, `${runId}/${stepId}`)) !== undefined) return true;
  // The run it started may have been deleted since.
  return (yield* store.steps(runId)).some(
    (each) => each.name === `${stepId}/start` && each.status === "completed",
  );
});

/** What a corrected step gives: with where it was made, as an approval may have told of another. */
const asMadeOn = (
  made: Schema.Json,
  { item, issueTitle }: Pick<AutomationStepValues, "item" | "issueTitle">,
): Schema.Json =>
  typeof made !== "object" || made === null || Array.isArray(made)
    ? made
    : {
        ...made,
        corrected: {
          ...(item === undefined ? {} : { item }),
          ...(issueTitle === undefined ? {} : { issueTitle }),
        },
      };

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

interface Outcome {
  readonly result: Schema.Json;
  readonly branch?: "yes" | "no";
}

/** An approval nobody can answer any more leaves the inbox's "For you", whatever the version. */
export const closesRequests =
  (inbox: AutomationInbox["Service"]) => (_payload: unknown, end: Pick<RunEnd, "id" | "outcome">) =>
    inbox.closeRun(end.id).pipe(
      Effect.flatten,
      // The cleanup of a cancelled run is tried again; that of another would pause a run that is done.
      Effect.catchIf(
        () => end.outcome !== "cancelled",
        (error) => Effect.logWarning("An ended run's requests were not closed", error),
      ),
      Effect.mapError(wholeText),
    );

/** The description of what started a run, read apart: no listing gives it. */
const triggerBody = (
  type: "issue" | "pullRequest",
  trigger: AutomationTrigger | null,
  fired: Fired,
) => {
  const project =
    trigger !== null && "project" in trigger && typeof trigger.project === "string"
      ? trigger.project
      : "";
  const address = { project, url: textOf(fired["url"]) };
  return stepLookingAgain(
    TRIGGER_BODY,
    { returns: Schema.String, ...MISSING_AT_FIRST },
    Effect.gen(function* () {
      const forge = yield* WorkflowForge;
      const read =
        type === "issue"
          ? yield* forge.issues.read(address)
          : yield* forge.pullRequests.read(address);
      return read.body;
    }).pipe(explained({ id: "trigger", title: "", type, project, action: "read" })),
  );
};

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
  readonly tasks: AutomationTasks["Service"];
  readonly workflowOf: (name: string) => WorkflowDefinition | undefined;
}): WorkflowDefinition => {
  const { graph, inbox, tasks } = input;
  const steps = new Map(graph.steps.map((each) => [each.id, each] as const));
  const next = (from: string, branch?: "yes" | "no") =>
    graph.links.find((link) => link.from === from && link.branch === branch)?.to;
  const whileRunning: AutomationWhileRunning = whileRunningOf(graph);
  const approvals = new Set(
    graph.steps.filter((each) => each.type === "approval").map((each) => each.id),
  );
  /** The last bot that worked in this run. */
  const lastBot = (results: ReadonlyMap<string, Schema.Json>) => {
    const bot = [...results.keys()]
      .map((id) => steps.get(id))
      .findLast((each) => each?.type === "bot");
    if (bot?.type !== "bot" || bot.bot === undefined) return {};
    return { bot: botOf(bot) };
  };

  const noteIntent = Effect.fnUntraced(function* (
    each: IssueStep | PullRequestStep,
    results: ReadonlyMap<string, Schema.Json>,
    runId: string,
    key: string,
  ) {
    const about = yield* intentOf(each, results);
    if (about === null) return;
    yield* inbox.intend({ runId, step: key, automationId: input.id, ...about });
  });

  /**
   * Runs the code of a step as a person corrected it in this run, read each time it is tried. When
   * it stops on what it was to write, that is kept whole for them to correct.
   */
  const asCorrected = Effect.fnUntraced(function* <A, R>(
    each: IssueStep | PullRequestStep,
    results: ReadonlyMap<string, Schema.Json>,
    runId: string,
    code: (now: IssueStep | PullRequestStep, key: string) => Effect.Effect<A, StepError, R>,
  ) {
    const fix = yield* explained(each)(inbox.fixOf(runId, each.id));
    const now = fix === null ? each : withFix(each, fix.values);
    const key = fix === null ? each.id : `${each.id}/fix${fix.count}`;
    return yield* code(now, key).pipe(
      Effect.tapError((error) =>
        isFixable(error, now)
          ? inbox.noteValues(input.id, runId, each.id, valuesOf(now, results))
          : Effect.void,
      ),
      explained(now, () => writtenBy(now, results)),
    );
  });

  const run = (
    each: AutomationStep,
    results: ReadonlyMap<string, Schema.Json>,
    runId: string,
  ): Effect.Effect<Outcome, WorkflowStop, InRun> => {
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
          const pins = yield* stepLookingAgain(
            `${each.id}/pins`,
            { returns: Schema.Array(PinnedMerge), ...MISSING_AT_FIRST },
            explain(Effect.suspend(() => pinMerges(graph, each.id, results))),
          );
          yield* step(
            `${each.id}/open`,
            { returns: Schema.Null },
            Effect.gen(function* () {
              const merges = pins.flatMap(({ url, name, headSha, state }) =>
                state === "merged" ? [] : [{ url, name, headSha }],
              );
              const ahead = yield* aheadOf(graph, each.id, { results, approvals, pins });
              const asked = (deadline: string | null) =>
                inbox.put({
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
                    ...(each.timeout === undefined
                      ? {}
                      : { onTimeout: each.onTimeout === "approve" ? "approve" : "refuse" }),
                    ...(merges.length === 0 ? {} : { merges }),
                    ...aboutOf(results),
                    ...lastBot(results),
                    ...ahead,
                  },
                });
              // Its time counts from when the owner can answer.
              yield* stored(
                Effect.flatMap(DateTime.now, (now) =>
                  asked(
                    each.timeout === undefined
                      ? null
                      : DateTime.formatIso(DateTime.addDuration(now, durationOf(each.timeout))),
                  ),
                ),
              );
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
                `No workflow "${name}" runs on this server. Allow the workflow files on the Automations page, or add its file.`,
                { code: "missingWorkflow", name },
              ),
            ),
          ).pipe(Effect.as({ result: null }));
        }
        const payload = payloadOf(each.payload, results);
        return Effect.gen(function* () {
          // A workflow started already is waited for, even when its file has changed since.
          const failure = (yield* isStarted(name, each.id))
            ? null
            : yield* payloadFailure(definition, payload);
          if (failure !== null) {
            yield* step(
              each.id,
              { returns: Schema.Null, retry: { times: 0 } },
              Effect.fail(failure),
            );
          }
          const ended = yield* invoke(
            each.id,
            definition as WorkflowDefinition<Schema.Json>,
            payload,
          );
          return {
            result:
              ended.outcome === "completed"
                ? { outcome: ended.outcome, value: Option.getOrNull(jsonOf(ended.value ?? null)) }
                : { outcome: ended.outcome, reason: ended.reason },
          };
        });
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
          yield* stepLookingAgain(
            `${each.id}/intent`,
            { returns: Schema.Null, ...MISSING_AT_FIRST },
            asCorrected(each, results, runId, (now, key) =>
              Effect.as(noteIntent(now, results, runId, key), null),
            ),
          );
          const result = yield* stepLookingAgain(
            each.id,
            { returns: Schema.Json, ...MISSING_AT_FIRST },
            asCorrected(
              each,
              results,
              runId,
              Effect.fnUntraced(function* (now, key) {
                // Corrected since its intent was noted, it has none of its own yet.
                if (key !== each.id && !(yield* inbox.isIntended(runId, key))) {
                  yield* noteIntent(now, results, runId, key);
                }
                const writing = { results, automationId: input.id, runId, key, inbox, approvals };
                const made = yield* now.type === "issue"
                  ? issueAction(now, writing)
                  : pullRequestAction(now, writing);
                return key === each.id || now.action === "read"
                  ? made
                  : asMadeOn(made, valuesOf(now, results));
              }),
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
            (isAutomationStartedByOthers(trigger) ? "approval-required" : undefined);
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
      case "prompt":
        // A task that cannot send says so and is over: its next time comes round as it did.
        return Effect.gen(function* () {
          // Decided once: a run cut short sends again to the same place, where it is not repeated.
          const threadId = yield* stepOrStop(
            `${each.id}/thread`,
            { returns: Schema.NullOr(ThreadId) },
            tasks.threadFor(input.id, each),
          );
          const sent = yield* stepOrStop(
            each.id,
            { returns: AutomationPromptResult },
            tasks
              .send({
                automationId: input.id,
                runId,
                step: each,
                threadId,
                filledIn: filledInOf(results.get("trigger")),
              })
              .pipe(Effect.map((to) => ({ threadId: to }))),
          );
          return { result: sent };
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
      const about = trigger !== null && usesTriggerBody(graph) ? kindOf(trigger) : null;
      const body =
        about === null || fired["body"] !== undefined
          ? {}
          : { body: yield* triggerBody(about, trigger, fired) };
      const results = new Map<string, Schema.Json>([["trigger", { ...fired, ...body }]]);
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
    // A version keeps its steps for good: a change makes another one.
    fixed: true,
    // Its own tries come first: the owner hears of a failure once only they can do something.
    onPause: (payload: AutomationRunInput | Fired, pause) => {
      if (pause.resumes) return Effect.succeed(Effect.void);
      const item = itemOf(firedOf(payload));
      const failed = pause.step.split("/", 1)[0] ?? pause.step;
      return inbox
        .runFailed({
          automationId: input.id,
          runId: pause.id,
          step: failed,
          stepTitle: steps.get(failed)?.title ?? "",
          tries: pause.tries,
          // It names the item, which differs from a run to the next when the state is gone for all.
          reason: pause.failure?.code === "missingState" ? "" : pause.reason,
          failure: pause.failure ?? { code: "failed" },
          ...(item === null ? {} : { about: item }),
        })
        .pipe(Effect.orDie);
    },
    onResume: (runId, options) => Effect.orDie(inbox.runGoesOn(runId, options)),
    onCancel: (runId) => Effect.orDie(inbox.closeRequests(runId)),
  };
};
