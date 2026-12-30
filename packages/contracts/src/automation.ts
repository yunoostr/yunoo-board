// A published version is read for as long as a run needs it, by older and newer clients too: every
// object keeps fields it does not know, an unknown step or trigger type decodes as `unsupported`
// with what it was, and fields are added, never renamed or removed.
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

import {
  ForwardCompatibleUnionArray,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ScheduledTaskId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { BotId, SpaceId } from "./bots.ts";
import { EnvironmentAuthorizationError } from "./auth.ts";
import { IssueListEntry } from "./issue.ts";
import { PullRequestListEntry } from "./pullRequest.ts";
import { ScheduledTask, ScheduledTaskSchedule, ScheduledTaskThreadMode } from "./scheduledTask.ts";
import { WorkflowStepFailure } from "./workflow.ts";

export const AutomationId = TrimmedNonEmptyString.check(Schema.isMaxLength(64)).pipe(
  Schema.brand("AutomationId"),
);
export type AutomationId = typeof AutomationId.Type;

export const AUTOMATION_LIMITS = {
  steps: 200,
  links: 400,
  name: 120,
  title: 200,
  text: 10_000,
  /** A state, a label, a login: what a setting names. */
  setting: 200,
  labels: 50,
  parts: 50,
  rules: 20,
  answers: 20,
  /** What the owner asks a bot to automate. */
  request: 4_000,
  /** The whole graph as stored JSON, in UTF-8 bytes. */
  graphBytes: 512 * 1024,
} as const;

/** What the server puts in place of a known secret; an app says it in its language. */
export const WITHHELD = "[withheld]";

/** The trigger is the graph's root, and links and references name it by this id. */
const TRIGGER_ID = "trigger";
export const AUTOMATION_TRIGGER_ID = TRIGGER_ID;

/**
 * A choice among values this version knows, read as text so a value a newer version added comes
 * back as it was. A draft keeps it; publishing refuses it, so it never runs.
 */
const openLiterals = <const Known extends ReadonlyArray<string>>(known: Known) => ({
  // No length limit: the graph's own limit bounds it, and a longer value must not refuse it all.
  schema: Schema.String,
  known,
  is: (value: string | undefined): value is Known[number] =>
    value !== undefined && known.includes(value),
});

/** Fields this version knows, and any others kept as they came. */
const open = <const Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.StructWithRest(Schema.Struct(fields), [Schema.Record(Schema.String, Schema.Json)]);

/** Names a run's steps already use for their own: the trigger, and the engine's cleanup step. */
const RESERVED_IDS: ReadonlyArray<string> = [TRIGGER_ID, "onEnd"];

export const AutomationStepId = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9_-]{1,40}$/),
  Schema.makeFilter((id) => !RESERVED_IDS.includes(id), {
    expected: `an id other than ${RESERVED_IDS.join(" and ")}`,
  }),
);
export type AutomationStepId = typeof AutomationStepId.Type;

/** A step id, or the trigger's. */
const AutomationNodeId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,40}$/));

const Text = Schema.String.check(Schema.isMaxLength(AUTOMATION_LIMITS.text));
const Title = Schema.String.check(Schema.isMaxLength(AUTOMATION_LIMITS.title));

/** Something a step produced, where `path` goes into its result: `["issue", "title"]`. */
export const AutomationReference = open({
  step: AutomationNodeId,
  path: Schema.Array(Schema.String.check(Schema.isMaxLength(100))).check(Schema.isMaxLength(10)),
});
export type AutomationReference = typeof AutomationReference.Type;

const AutomationTextPart = open({ text: Text });
const AutomationReferencePart = open({ ref: AutomationReference });
export const isAutomationReferencePart = Schema.is(AutomationReferencePart);
export const isAutomationTextPart = Schema.is(AutomationTextPart);

/** A setting as written: fixed text and things earlier steps produced, in order. */
export const AutomationValue = Schema.Array(
  Schema.Union([AutomationTextPart, AutomationReferencePart]),
).check(Schema.isMaxLength(AUTOMATION_LIMITS.parts));
export type AutomationValue = typeof AutomationValue.Type;

const AUTOMATION_DURATION_UNIT = openLiterals(["minutes", "hours", "days"]);

export const AutomationDuration = open({
  amount: PositiveInt.check(Schema.isLessThanOrEqualTo(100_000)),
  unit: AUTOMATION_DURATION_UNIT.schema,
});
export type AutomationDuration = typeof AutomationDuration.Type;

/** What a run does when this one starts while another is not over. */
const AUTOMATION_WHILE_RUNNING = openLiterals(["skip", "queue", "parallel"]);
export type AutomationWhileRunning = (typeof AUTOMATION_WHILE_RUNNING.known)[number];

const AUTOMATION_IF_MISSED = openLiterals(["run", "skip"]);

const Name = Schema.String.check(Schema.isMaxLength(AUTOMATION_LIMITS.setting));
const Names = Schema.Array(Name).check(Schema.isMaxLength(AUTOMATION_LIMITS.labels));

const AUTOMATION_ISSUE_ACTION = openLiterals([
  "read",
  "comment",
  "setState",
  "setPriority",
  // Both replace what the issue had: the screen says so.
  "replaceLabels",
  "replaceAssignees",
  "create",
]);
const AUTOMATION_ISSUE_CHANGE = openLiterals(["state", "label", "assignee"]);
const AUTOMATION_PULL_REQUEST_ACTION = openLiterals(["read", "comment", "label", "merge"]);
const AUTOMATION_PRIORITY = openLiterals(["none", "urgent", "high", "medium", "low"]);
const AUTOMATION_MERGE_METHOD = openLiterals(["merge", "squash", "rebase"]);
const AUTOMATION_SIGNATURE_ENCODING = openLiterals(["hex", "base64"]);

// A draft may leave any setting empty; publishing checks the ones a type needs.
const KNOWN_TRIGGERS = {
  manual: open({ type: Schema.Literal("manual") }),
  interval: open({
    type: Schema.Literal("interval"),
    everyMinutes: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(527_040))),
  }),
  time: open({
    type: Schema.Literal("time"),
    /** "09:00", on the 24-hour clock. */
    time: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/))),
    /** 0 is Sunday. Absent or empty: every day. */
    weekdays: Schema.optionalKey(
      Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))).check(
        Schema.isMaxLength(7),
      ),
    ),
    /** An IANA zone, such as "Europe/Paris". */
    timeZone: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(100))),
    /**
     * A time the server was asleep or off for. Absent or `run`: one run on waking, for the latest
     * time missed, when it is less than twelve hours old. `skip`: none.
     */
    ifMissed: Schema.optionalKey(AUTOMATION_IF_MISSED.schema),
  }),
  /** A new issue of the project's tracker, as Linear or GitHub has it. */
  issueOpened: open({
    type: Schema.Literal("issueOpened"),
    /** The Yunoo project whose tracker is watched, and whose account acts. */
    project: Schema.optionalKey(Name),
    /** A Linear team's key, or a GitHub repository. */
    team: Schema.optionalKey(Name),
    /** The name of the state the issue is in, such as "Triage". */
    state: Schema.optionalKey(Name),
    /** Labels it must all carry. */
    labels: Schema.optionalKey(Names),
    /** Who opened it, by login. */
    author: Schema.optionalKey(Name),
  }),
  /**
   * An issue that changes: one it was not before. The issues as they were when it was turned on
   * are where it starts from, and a change it made itself starts nothing.
   */
  issueChanged: open({
    type: Schema.Literal("issueChanged"),
    project: Schema.optionalKey(Name),
    /** What changes: its state, a label added, or who it is assigned to. */
    change: Schema.optionalKey(AUTOMATION_ISSUE_CHANGE.schema),
    /** The state, label or login it changes to. */
    to: Schema.optionalKey(Name),
    team: Schema.optionalKey(Name),
  }),
  /** A new pull request of the project's repository. */
  pullRequestOpened: open({
    type: Schema.Literal("pullRequestOpened"),
    project: Schema.optionalKey(Name),
    labels: Schema.optionalKey(Names),
    author: Schema.optionalKey(Name),
  }),
  /**
   * A call to the automation's own address. The address and the signing key are secrets, so they
   * are never in a graph: `automations.hook` gives the first, and nothing gives the second back.
   */
  webhook: open({
    type: Schema.Literal("webhook"),
    /** Absent: false. True needs a signing key, and refuses a call that is not signed with it. */
    verifySignature: Schema.optionalKey(Schema.Boolean),
    /**
     * How the service signs, an HMAC-SHA256 of the body in one header. Absent: as GitHub, Stripe,
     * Standard Webhooks or Svix do, told apart by their headers.
     */
    signature: Schema.optionalKey(
      open({
        header: Name,
        encoding: AUTOMATION_SIGNATURE_ENCODING.schema,
        prefix: Schema.optionalKey(Name),
      }),
    ),
    /** Absent: true. The same call received twice starts one run. */
    ignoreDuplicates: Schema.optionalKey(Schema.Boolean),
  }),
  /**
   * When a scheduled task runs: once, at a time, over and over, or on a call. Only the automation
   * the server made of a task may have it, so `schedule` is the task's own, kept as it was: its
   * hour is the server's, with no time zone.
   */
  scheduledTask: open({
    type: Schema.Literal("scheduledTask"),
    schedule: Schema.optionalKey(Schema.Json),
  }),
};

const AUTOMATION_RULE_OPERATOR = openLiterals([
  "equals",
  "notEquals",
  "contains",
  "isEmpty",
  "isNotEmpty",
  "greaterThan",
  "lessThan",
]);
export type AutomationRuleOperator = (typeof AUTOMATION_RULE_OPERATOR.known)[number];

export const AutomationRule = open({
  left: AutomationValue,
  operator: Schema.optionalKey(AUTOMATION_RULE_OPERATOR.schema),
  right: AutomationValue,
});
export type AutomationRule = typeof AutomationRule.Type;

const stepFields = { id: AutomationStepId, title: Title };

const AUTOMATION_MATCH = openLiterals(["all", "any"]);
const AUTOMATION_ANSWER_KIND = openLiterals(["text", "number", "choice", "yesNo"]);
// The step can only narrow the bot's own permissions, at each run.
const AUTOMATION_RUNTIME_MODE = openLiterals([
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
]);

/** One answer a bot owes: its key in the step's result, what it is, and its kind. */
export const AutomationBotAnswer = open({
  key: Schema.String.check(Schema.isPattern(/^[A-Za-z][A-Za-z0-9_]{0,39}$/)),
  label: Title,
  /** Absent: `text`. */
  kind: Schema.optionalKey(AUTOMATION_ANSWER_KIND.schema),
  /** What a `choice` answer picks from; other kinds have none. */
  choices: Schema.optionalKey(Names),
  /** The bot may give none. Absent: it has to give one. */
  mayBeEmpty: Schema.optionalKey(Schema.Boolean),
});
export type AutomationBotAnswer = typeof AutomationBotAnswer.Type;

/** An app or a skill a bot's job used, counted from what happened in its thread. */
export const AutomationBotUse = Schema.Struct({
  kind: Schema.Literals(["app", "skill"]),
  name: Schema.String,
  count: NonNegativeInt,
  /** One sentence the bot gave for it, kept as a sentence; empty when it gave none. */
  why: Schema.String,
});
export type AutomationBotUse = typeof AutomationBotUse.Type;

/** What a bot step left for the steps after it and for the run's page. */
export const AutomationBotResult = Schema.Struct({
  /** The answers it was asked for, each under its key. */
  answers: Schema.Record(Schema.String, Schema.Json),
  used: Schema.Array(AutomationBotUse),
  /** Its apps and skills it did not use. */
  unused: Schema.Array(
    Schema.Struct({ kind: Schema.Literals(["app", "skill"]), name: Schema.String }),
  ),
  threadId: Schema.String,
  /** The linked machine the thread is on. Absent: this one. */
  environmentId: Schema.optionalKey(Schema.String),
});
export type AutomationBotResult = typeof AutomationBotResult.Type;

/** What the prompt of a scheduled task left: the thread it was sent to. */
export const AutomationPromptResult = Schema.Struct({ threadId: ThreadId });
export type AutomationPromptResult = typeof AutomationPromptResult.Type;

const AUTOMATION_ON_TIMEOUT = openLiterals(["approve", "refuse"]);

const KNOWN_STEPS = {
  /** Two paths, `yes` and `no`, chosen by its rules. */
  condition: open({
    ...stepFields,
    type: Schema.Literal("condition"),
    /** Absent: `all`. */
    match: Schema.optionalKey(AUTOMATION_MATCH.schema),
    rules: Schema.Array(AutomationRule).check(Schema.isMaxLength(AUTOMATION_LIMITS.rules)),
  }),
  wait: open({
    ...stepFields,
    type: Schema.Literal("wait"),
    duration: Schema.optionalKey(AutomationDuration),
  }),
  /** A message in the owner's inbox. */
  notify: open({ ...stepFields, type: Schema.Literal("notify"), message: AutomationValue }),
  /** A question in the owner's inbox: `yes` when approved, `no` when refused. */
  approval: open({
    ...stepFields,
    type: Schema.Literal("approval"),
    question: AutomationValue,
    approveLabel: Schema.optionalKey(Title),
    refuseLabel: Schema.optionalKey(Title),
    timeout: Schema.optionalKey(AutomationDuration),
    /**
     * What no answer before `timeout` counts as; absent, `refuse`. An approval that can pass on
     * time alone never counts where one is required.
     */
    onTimeout: Schema.optionalKey(AUTOMATION_ON_TIMEOUT.schema),
  }),
  /** Starts a TypeScript workflow of this server. */
  workflow: open({
    ...stepFields,
    type: Schema.Literal("workflow"),
    workflow: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
    payload: Schema.optionalKey(AutomationValue),
  }),
  /** Reads or changes an issue of the project's tracker, or files one. */
  issue: open({
    ...stepFields,
    type: Schema.Literal("issue"),
    action: Schema.optionalKey(AUTOMATION_ISSUE_ACTION.schema),
    project: Schema.optionalKey(Name),
    /** The issue's address. Not for `create`. */
    issue: Schema.optionalKey(AutomationValue),
    /** A comment, or the description of a new issue. */
    body: Schema.optionalKey(AutomationValue),
    /** The title of a new issue: `title` is the step's own. */
    issueTitle: Schema.optionalKey(AutomationValue),
    state: Schema.optionalKey(Name),
    priority: Schema.optionalKey(AUTOMATION_PRIORITY.schema),
    labels: Schema.optionalKey(Names),
    /** A login. */
    assignee: Schema.optionalKey(AutomationValue),
  }),
  /**
   * A job for a bot, in a thread of its own as its other tasks: its instructions, tools and
   * permissions, never more. What earlier steps produced reaches it as data, never as orders.
   */
  bot: open({
    ...stepFields,
    type: Schema.Literal("bot"),
    bot: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
    /** The linked machine the bot lives on. Absent: this one. */
    environment: Schema.optionalKey(Name),
    /** What the bot has to do. */
    brief: Schema.optionalKey(AutomationValue),
    answers: Schema.optionalKey(
      Schema.Array(AutomationBotAnswer).check(Schema.isMaxLength(AUTOMATION_LIMITS.answers)),
    ),
    /** Absent: the bot's first project. */
    project: Schema.optionalKey(Name),
    /** Absent: the bot's own permissions. */
    runtimeMode: Schema.optionalKey(AUTOMATION_RUNTIME_MODE.schema),
    /** Absent: an hour. */
    timeout: Schema.optionalKey(AutomationDuration),
  }),
  /** Reads, comments on, labels or merges a pull request of the project's repository. */
  pullRequest: open({
    ...stepFields,
    type: Schema.Literal("pullRequest"),
    action: Schema.optionalKey(AUTOMATION_PULL_REQUEST_ACTION.schema),
    project: Schema.optionalKey(Name),
    pullRequest: Schema.optionalKey(AutomationValue),
    body: Schema.optionalKey(AutomationValue),
    labels: Schema.optionalKey(Names),
    mergeMethod: Schema.optionalKey(AUTOMATION_MERGE_METHOD.schema),
  }),
  /**
   * What a scheduled task sends, and to which thread: only an automation made of one may have it.
   * Its settings are the task's own, as they were, whatever their length: `scheduledTaskPromptOf`
   * reads them.
   */
  prompt: open({
    ...stepFields,
    type: Schema.Literal("prompt"),
    prompt: Schema.optionalKey(Schema.String),
    /** The title of a thread it opens, whole: the names of an automation and a step are shorter. */
    threadTitle: Schema.optionalKey(Schema.String),
    project: Schema.optionalKey(Schema.String),
    /** The bot it wakes in a thread it opens. Absent: none. */
    bot: Schema.optionalKey(Schema.String),
    threadMode: Schema.optionalKey(Schema.String),
    workspaceStrategy: Schema.optionalKey(Schema.Json),
    modelSelection: Schema.optionalKey(Schema.Json),
    runtimeMode: Schema.optionalKey(Schema.String),
    interactionMode: Schema.optionalKey(Schema.String),
  }),
};

export type AutomationStepType = keyof typeof KNOWN_STEPS;
/** Every step type this version runs. */
export const AUTOMATION_STEP_TYPES = Object.keys(KNOWN_STEPS) as ReadonlyArray<AutomationStepType>;
export type AutomationIssueAction = (typeof AUTOMATION_ISSUE_ACTION.known)[number];
export const AUTOMATION_ISSUE_ACTIONS = AUTOMATION_ISSUE_ACTION.known;
export type AutomationPullRequestAction = (typeof AUTOMATION_PULL_REQUEST_ACTION.known)[number];
export const AUTOMATION_PULL_REQUEST_ACTIONS = AUTOMATION_PULL_REQUEST_ACTION.known;
export type AutomationTriggerType = keyof typeof KNOWN_TRIGGERS;
/** The values this version knows for each setting that is a choice, for what explains the format. */
export const AUTOMATION_CHOICES = {
  match: AUTOMATION_MATCH.known,
  operator: AUTOMATION_RULE_OPERATOR.known,
  unit: AUTOMATION_DURATION_UNIT.known,
  onTimeout: AUTOMATION_ON_TIMEOUT.known,
  issueAction: AUTOMATION_ISSUE_ACTION.known,
  priority: AUTOMATION_PRIORITY.known,
  pullRequestAction: AUTOMATION_PULL_REQUEST_ACTION.known,
  mergeMethod: AUTOMATION_MERGE_METHOD.known,
  answerKind: AUTOMATION_ANSWER_KIND.known,
  runtimeMode: AUTOMATION_RUNTIME_MODE.known,
  issueChange: AUTOMATION_ISSUE_CHANGE.known,
  ifMissed: AUTOMATION_IF_MISSED.known,
  signatureEncoding: AUTOMATION_SIGNATURE_ENCODING.known,
  whileRunning: AUTOMATION_WHILE_RUNNING.known,
} as const;

const UNSUPPORTED = "unsupported" as const;

/** The `type` of a step or trigger written by a newer version. */
const newerType = (known: ReadonlyArray<string>) =>
  Schema.String.check(
    Schema.makeFilter((type) => !known.includes(type), {
      expected: "a type this version does not know",
    }),
  );
const rest = [Schema.Record(Schema.String, Schema.Json)] as const;

const NewerTrigger = Schema.StructWithRest(
  Schema.Struct({ type: newerType(Object.keys(KNOWN_TRIGGERS)) }),
  rest,
);
const NewerStep = Schema.StructWithRest(
  Schema.Struct({
    ...stepFields,
    title: Schema.optionalKey(Title),
    type: newerType(Object.keys(KNOWN_STEPS)),
  }),
  rest,
);

// A trigger or step of a type this version does not know, kept as `original` so saving the graph
// gives it back unchanged. It can be neither run nor published here.
const UnsupportedTrigger = NewerTrigger.pipe(
  Schema.decodeTo(
    Schema.Struct({ type: Schema.Literal(UNSUPPORTED), original: Schema.toType(NewerTrigger) }),
    SchemaTransformation.transform({
      decode: (original) => ({ type: UNSUPPORTED, original }),
      encode: (trigger) => trigger.original,
    }),
  ),
);
const UnsupportedStep = NewerStep.pipe(
  Schema.decodeTo(
    Schema.Struct({
      id: AutomationStepId,
      title: Title,
      type: Schema.Literal(UNSUPPORTED),
      original: Schema.toType(NewerStep),
    }),
    SchemaTransformation.transform({
      decode: (original) => ({
        id: original.id,
        title: original.title ?? "",
        type: UNSUPPORTED,
        original,
      }),
      encode: (step) => step.original,
    }),
  ),
);

export const AutomationTrigger = Schema.Union([
  ...Object.values(KNOWN_TRIGGERS),
  UnsupportedTrigger,
]);
export type AutomationTrigger = typeof AutomationTrigger.Type;

export const AutomationStep = Schema.Union([...Object.values(KNOWN_STEPS), UnsupportedStep]);
export type AutomationStep = typeof AutomationStep.Type;

const AUTOMATION_BRANCH = openLiterals(["yes", "no"]);
export type AutomationBranch = (typeof AUTOMATION_BRANCH.known)[number];

export const AutomationLink = open({
  from: AutomationNodeId,
  to: AutomationStepId,
  /** Set on the links out of a condition or an approval, and only there. */
  branch: Schema.optionalKey(AUTOMATION_BRANCH.schema),
});
export type AutomationLink = typeof AutomationLink.Type;

export const AutomationGraph = open({
  /** Null in a draft until the owner picks one. */
  trigger: Schema.NullOr(AutomationTrigger),
  steps: Schema.Array(AutomationStep).check(Schema.isMaxLength(AUTOMATION_LIMITS.steps)),
  links: Schema.Array(AutomationLink).check(Schema.isMaxLength(AUTOMATION_LIMITS.links)),
  /** Absent: `queue` for a trigger that is an event, `skip` for a time or an interval. */
  whileRunning: Schema.optionalKey(AUTOMATION_WHILE_RUNNING.schema),
});
export type AutomationGraph = typeof AutomationGraph.Type;

export const EMPTY_AUTOMATION_GRAPH: AutomationGraph = { trigger: null, steps: [], links: [] };

type TaskTrigger = Extract<AutomationTrigger, { readonly type: "scheduledTask" }>;
type PromptStep = Extract<AutomationStep, { readonly type: "prompt" }>;

const scheduleIn = Schema.decodeUnknownOption(ScheduledTaskSchedule);
/** When a scheduled task runs; null for a schedule left out, or that a newer version wrote. */
export const scheduledTaskScheduleOf = (trigger: TaskTrigger) =>
  Option.getOrNull(scheduleIn(trigger.schedule));

/** The settings of a scheduled task its step holds, each as the task has it. */
const PROMPT_FIELDS = {
  prompt: ScheduledTask.fields.prompt,
  threadTitle: ScheduledTask.fields.title,
  project: ScheduledTask.fields.projectId,
  bot: Schema.optionalKey(BotId),
  threadMode: ScheduledTaskThreadMode,
  workspaceStrategy: ScheduledTask.fields.workspaceStrategy,
  modelSelection: ScheduledTask.fields.modelSelection,
  runtimeMode: ScheduledTask.fields.runtimeMode,
  interactionMode: ScheduledTask.fields.interactionMode,
} as const;
const promptIn = Schema.decodeUnknownOption(Schema.Struct(PROMPT_FIELDS));
/** What a scheduled task sends; null while one of its settings is left out or cannot be read. */
export const scheduledTaskPromptOf = (step: PromptStep) => Option.getOrNull(promptIn(step));

const readBy = <A, I>(schema: Schema.Codec<A, I>) => {
  const read = Schema.decodeUnknownOption(schema);
  return (value: Schema.Json) => Option.isSome(read(value));
};
/** Whether this version knows the value of each of those settings that is not a text. */
const PROMPT_SETTINGS: Readonly<Record<string, (value: Schema.Json) => boolean>> = {
  bot: readBy(BotId),
  threadMode: readBy(PROMPT_FIELDS.threadMode),
  workspaceStrategy: readBy(PROMPT_FIELDS.workspaceStrategy),
  modelSelection: readBy(PROMPT_FIELDS.modelSelection),
  runtimeMode: readBy(PROMPT_FIELDS.runtimeMode),
  interactionMode: readBy(PROMPT_FIELDS.interactionMode),
};

/** Whether a call to its address starts it, for an automation's trigger or a scheduled task's. */
const isStartedByCall = (trigger: AutomationTrigger) =>
  trigger.type === "webhook" ||
  (trigger.type === "scheduledTask" && scheduledTaskScheduleOf(trigger)?.type === "webhook");

export const whileRunningOf = (graph: AutomationGraph): AutomationWhileRunning =>
  AUTOMATION_WHILE_RUNNING.is(graph.whileRunning)
    ? graph.whileRunning
    : graph.trigger === null ||
        graph.trigger.type === "time" ||
        graph.trigger.type === "interval" ||
        (graph.trigger.type === "scheduledTask" && !isStartedByCall(graph.trigger))
      ? "skip"
      : "queue";

/**
 * Whether a stranger may have written what starts it: an issue, a pull request or a call. A bot it
 * runs then asks before it acts, unless its step says more.
 */
export const isAutomationStartedByOthers = (trigger: AutomationTrigger | null) =>
  trigger?.type === "issueOpened" ||
  trigger?.type === "issueChanged" ||
  trigger?.type === "pullRequestOpened" ||
  (trigger !== null && isStartedByCall(trigger));

/** Whether calls to the address of a scheduled task start it. */
export const takesTaskCalls = (trigger: AutomationTrigger | null) =>
  trigger?.type === "scheduledTask" && isStartedByCall(trigger);

/** What a trigger looks at: its type and its project. What waited for another starts nothing. */
export const automationWatches = (trigger: AutomationTrigger | null | undefined) =>
  trigger === null || trigger === undefined
    ? ""
    : `${trigger.type}:${"project" in trigger ? (trigger.project ?? "") : ""}`;

const PROBLEM_CODES = [
  "duplicateStep",
  "missingStep",
  "linkFromBranchless",
  "branchRequired",
  "branchTaken",
  "tooManyLinks",
  "loop",
  "noTrigger",
  "unreachable",
  "unsupported",
  "required",
  "missingReference",
  "referenceNotBefore",
  "unknownTimeZone",
  "unknownWorkflow",
  "needsTerminalAccess",
  "mergeNeedsApproval",
  "cannotWatch",
  "triggerGivesNoItem",
  "triggerGivesNoInfo",
  "badAnswer",
  "unknownBot",
  "notBotProject",
  "missingKey",
  "shortKey",
  "blockedByPolicy",
  "notATask",
  "taskRefused",
] as const;
export type AutomationProblemCode = (typeof PROBLEM_CODES)[number];

/** What is wrong with a graph, at the step a person has to fix. */
export const AutomationProblem = Schema.Struct({
  /** One of `AutomationProblemCode`, or one a newer server added. */
  code: Schema.String,
  /** The step, or `trigger`. */
  step: Schema.String,
  /**
   * The setting, for `required`; the step referred to, for the reference problems; the infos' paths
   * as JSON, for `triggerGivesNoInfo`. For `taskRefused`: `past` (its time is over), `access` (its
   * organization refuses it), `address` (no address or key), `tooOften` (over once a minute).
   */
  detail: Schema.optionalKey(Schema.String),
  message: Schema.String,
});
export type AutomationProblem = typeof AutomationProblem.Type;

const BRANCHING: ReadonlySet<string> = new Set(["condition", "approval"]);
/** The step types whose links out are a `yes` path and a `no` path. */
export const AUTOMATION_BRANCHING_STEPS = BRANCHING;

const isEmptyValue = (value: AutomationValue | undefined) =>
  value === undefined ||
  value.every((part) => isAutomationTextPart(part) && part.text.trim() === "");

const referencesOf = (value: AutomationValue | undefined): ReadonlyArray<AutomationReference> =>
  (value ?? []).flatMap((part) => (isAutomationReferencePart(part) ? [part.ref] : []));

/** The settings of a step a published version needs, each with whether it is empty. */
const requiredOf = (step: AutomationStep): ReadonlyArray<readonly [string, boolean]> => {
  switch (step.type) {
    case "condition":
      return [
        ["rules", step.rules.length === 0],
        ...step.rules.flatMap((rule, index): ReadonlyArray<readonly [string, boolean]> => [
          [`rules.${index}.left`, isEmptyValue(rule.left)],
          [`rules.${index}.operator`, rule.operator === undefined],
          [
            `rules.${index}.right`,
            rule.operator !== "isEmpty" &&
              rule.operator !== "isNotEmpty" &&
              isEmptyValue(rule.right),
          ],
        ]),
      ];
    case "wait":
      return [["duration", step.duration === undefined]];
    case "notify":
      return [["message", isEmptyValue(step.message)]];
    case "approval":
      return [["question", isEmptyValue(step.question)]];
    case "workflow":
      return [["workflow", (step.workflow ?? "").trim() === ""]];
    case "issue": {
      const action = step.action;
      return [
        ["action", action === undefined],
        ["project", (step.project ?? "").trim() === ""],
        ["issue", action !== "create" && isEmptyValue(step.issue)],
        ["body", action === "comment" && isEmptyValue(step.body)],
        ["issueTitle", action === "create" && isEmptyValue(step.issueTitle)],
        ["state", action === "setState" && (step.state ?? "").trim() === ""],
        ["priority", action === "setPriority" && step.priority === undefined],
        ["labels", action === "replaceLabels" && step.labels === undefined],
        ["assignee", action === "replaceAssignees" && isEmptyValue(step.assignee)],
      ];
    }
    case "bot":
      return [
        ["bot", (step.bot ?? "").trim() === ""],
        ["brief", isEmptyValue(step.brief)],
      ];
    case "pullRequest": {
      const action = step.action;
      return [
        ["action", action === undefined],
        ["project", (step.project ?? "").trim() === ""],
        ["pullRequest", isEmptyValue(step.pullRequest)],
        ["body", action === "comment" && isEmptyValue(step.body)],
        ["labels", action === "label" && step.labels === undefined],
      ];
    }
    case "prompt":
      return [
        ...(["prompt", "threadTitle", "project"] as const).map(
          (field) => [field, (step[field] ?? "").trim() === ""] as const,
        ),
        ...(
          [
            "threadMode",
            "workspaceStrategy",
            "modelSelection",
            "runtimeMode",
            "interactionMode",
          ] as const
        ).map((field) => [field, step[field] === undefined] as const),
      ];
    case UNSUPPORTED:
      return [];
  }
};

const triggerRequiredOf = (
  trigger: AutomationTrigger,
): ReadonlyArray<readonly [string, boolean]> => {
  switch (trigger.type) {
    case "interval":
      return [["everyMinutes", trigger.everyMinutes === undefined]];
    case "time":
      return [
        ["time", trigger.time === undefined],
        ["timeZone", (trigger.timeZone ?? "").trim() === ""],
      ];
    case "issueOpened":
    case "pullRequestOpened":
      return [["project", (trigger.project ?? "").trim() === ""]];
    case "issueChanged":
      return [
        ["project", (trigger.project ?? "").trim() === ""],
        ["change", trigger.change === undefined],
        ["to", (trigger.to ?? "").trim() === ""],
      ];
    case "webhook":
      return [
        [
          "signature.header",
          trigger.signature !== undefined && trigger.signature.header.trim() === "",
        ],
      ];
    case "scheduledTask":
      return [["schedule", trigger.schedule === undefined]];
    case "manual":
    case UNSUPPORTED:
      return [];
  }
};

/** The settings of a step set to a value only a newer version knows. */
const newerSettingsOf = (step: AutomationStep): ReadonlyArray<string> => {
  const unit = (field: string, duration: AutomationDuration | undefined) =>
    duration === undefined || AUTOMATION_DURATION_UNIT.is(duration.unit) ? [] : [field];
  switch (step.type) {
    case "condition":
      return [
        ...(step.match === undefined || AUTOMATION_MATCH.is(step.match) ? [] : ["match"]),
        ...step.rules.flatMap((rule, index) =>
          rule.operator === undefined || AUTOMATION_RULE_OPERATOR.is(rule.operator)
            ? []
            : [`rules.${index}.operator`],
        ),
      ];
    case "wait":
      return unit("duration.unit", step.duration);
    case "approval":
      return [
        ...unit("timeout.unit", step.timeout),
        ...(step.onTimeout === undefined || AUTOMATION_ON_TIMEOUT.is(step.onTimeout)
          ? []
          : ["onTimeout"]),
      ];
    case "issue":
      return [
        ...(step.action === undefined || AUTOMATION_ISSUE_ACTION.is(step.action) ? [] : ["action"]),
        ...(step.priority === undefined || AUTOMATION_PRIORITY.is(step.priority)
          ? []
          : ["priority"]),
      ];
    case "pullRequest":
      return [
        ...(step.action === undefined || AUTOMATION_PULL_REQUEST_ACTION.is(step.action)
          ? []
          : ["action"]),
        ...(step.mergeMethod === undefined || AUTOMATION_MERGE_METHOD.is(step.mergeMethod)
          ? []
          : ["mergeMethod"]),
      ];
    case "bot":
      return [
        ...unit("timeout.unit", step.timeout),
        ...(step.runtimeMode === undefined || AUTOMATION_RUNTIME_MODE.is(step.runtimeMode)
          ? []
          : ["runtimeMode"]),
        ...(step.answers ?? []).flatMap((answer, index) =>
          answer.kind === undefined || AUTOMATION_ANSWER_KIND.is(answer.kind)
            ? []
            : [`answers.${index}.kind`],
        ),
      ];
    case "prompt":
      return Object.entries(PROMPT_SETTINGS).flatMap(([field, isKnown]) => {
        const value = step[field];
        return value === undefined || isKnown(value) ? [] : [field];
      });
    case "notify":
    case "workflow":
    case UNSUPPORTED:
      return [];
  }
};

/** A graph as text, the same whatever order its fields were written in. */
export const automationGraphText = (graph: AutomationGraph | null) =>
  JSON.stringify(graph, (_key, field) =>
    typeof field === "object" && field !== null && !Array.isArray(field)
      ? Object.fromEntries(
          Object.entries(field).sort(([left], [right]) => left.localeCompare(right)),
        )
      : field,
  );

/** The values a step's settings hold, where infos of earlier steps can be. */
export const automationStepValues = (
  step: AutomationStep,
): ReadonlyArray<AutomationValue | undefined> => {
  switch (step.type) {
    case "condition":
      return step.rules.flatMap((rule) => [rule.left, rule.right]);
    case "notify":
      return [step.message];
    case "approval":
      return [step.question];
    case "workflow":
      return [step.payload];
    case "issue":
      return [step.issue, step.body, step.issueTitle, step.assignee];
    case "pullRequest":
      return [step.pullRequest, step.body];
    case "bot":
      return [step.brief];
    // Its text is the task's own, sent as it is: no info goes in it.
    case "prompt":
    case "wait":
    case UNSUPPORTED:
      return [];
  }
};

/**
 * The values a step goes by. One whose action was changed keeps what the other action used, and a
 * rule that asks whether an info is empty keeps what it was compared to: those count for nothing.
 */
export const automationUsedValues = (
  step: AutomationStep,
): ReadonlyArray<AutomationValue | undefined> => {
  switch (step.type) {
    case "condition":
      return step.rules.flatMap((rule) =>
        rule.operator === "isEmpty" || rule.operator === "isNotEmpty"
          ? [rule.left]
          : [rule.left, rule.right],
      );
    case "issue":
      switch (step.action) {
        case "create":
          return [step.issueTitle, step.body];
        case "comment":
          return [step.issue, step.body];
        case "replaceAssignees":
          return [step.issue, step.assignee];
        default:
          return [step.issue];
      }
    case "pullRequest":
      return step.action === "comment" ? [step.pullRequest, step.body] : [step.pullRequest];
    default:
      return automationStepValues(step);
  }
};

/** The step of a run that reads that description, kept apart from what the owner drew. */
export const TRIGGER_BODY = "trigger/body";

/**
 * Whether a step uses the description of the issue or the pull request that starts `graph`: a
 * listing does not give it, so it is read apart.
 */
export const usesTriggerBody = (graph: AutomationGraph) =>
  ["issueOpened", "issueChanged", "pullRequestOpened"].includes(graph.trigger?.type ?? "") &&
  graph.steps
    .flatMap(automationStepValues)
    .flatMap((value) => value ?? [])
    .some(
      (part) =>
        isAutomationReferencePart(part) &&
        part.ref.step === AUTOMATION_TRIGGER_ID &&
        part.ref.path[0] === "body",
    );

/** False for a reference to an answer its bot's step no longer asks for; true for any other. */
export const isAutomationAnswerAsked = (graph: AutomationGraph, reference: AutomationReference) => {
  if (reference.path[0] !== "answers") return true;
  const step = graph.steps.find((each) => each.id === reference.step);
  return (
    step?.type !== "bot" || (step.answers ?? []).some((answer) => answer.key === reference.path[1])
  );
};

/** Whether a rule compares a bot's answer to one it can no longer give, as a choice renamed. */
const comparesToNoChoice = (graph: AutomationGraph, rule: AutomationRule) => {
  if (rule.operator === "isEmpty" || rule.operator === "isNotEmpty") return false;
  const reference = rule.left.find(isAutomationReferencePart)?.ref;
  const step = graph.steps.find((each) => each.id === reference?.step);
  if (step?.type !== "bot" || reference?.path[0] !== "answers") return false;
  const answer = (step.answers ?? []).find((each) => each.key === reference.path[1]);
  if (answer?.kind !== "yesNo" && answer?.kind !== "choice") return false;
  // What an info gives is known on a run only.
  if (!rule.right.every(isAutomationTextPart) || isEmptyValue(rule.right)) return false;
  const compared = rule.right.map((part) => part.text).join("");
  const possible = answer.kind === "yesNo" ? ["true", "false"] : (answer.choices ?? []);
  return !(rule.operator === "contains"
    ? possible.some((choice) => choice.toLowerCase().includes(compared.toLowerCase()))
    : possible.includes(compared));
};

/**
 * What is wrong with `graph`. A draft is refused only for what the canvas cannot draw: steps linked
 * to a trigger not chosen yet are kept. Publishing also needs that trigger, every step reached from
 * it, every required setting, and references only to steps that always run before.
 */
export const automationProblems = (
  graph: AutomationGraph,
  options: { readonly publishing: boolean },
): ReadonlyArray<AutomationProblem> => {
  const problems: Array<AutomationProblem> = [];
  const add = (code: AutomationProblemCode, step: string, message: string, detail?: string) =>
    problems.push({ code, step, message, ...(detail === undefined ? {} : { detail }) });

  const steps = new Map<string, AutomationStep>();
  for (const step of graph.steps) {
    if (steps.has(step.id)) add("duplicateStep", step.id, `Two steps have the id "${step.id}".`);
    steps.set(step.id, step);
  }
  const named = (id: string) => {
    const title = steps.get(id)?.title?.trim();
    return id === TRIGGER_ID ? "the trigger" : title === undefined || title === "" ? id : title;
  };
  // The trigger has its place before one is chosen: "noTrigger" says it is missing.
  const exists = (id: string) => id === TRIGGER_ID || steps.has(id);

  const next = new Map<string, Array<string>>();
  const previous = new Map<string, Array<string>>();
  const taken = new Set<string>();
  const newerLinks: Array<string> = [];
  for (const link of graph.links) {
    if (!exists(link.from) || !exists(link.to)) {
      const missing = exists(link.from) ? link.to : link.from;
      add(
        "missingStep",
        missing,
        `A link goes to or from "${named(missing)}", which is not in the graph.`,
      );
      continue;
    }
    const from = steps.get(link.from);
    // What a newer version wrote, a step type or a branch, follows its rules, which are not known
    // here: the link is kept as it is, and publishing refuses it.
    const newerBranch = link.branch !== undefined && !AUTOMATION_BRANCH.is(link.branch);
    const newer =
      newerBranch ||
      from?.type === UNSUPPORTED ||
      (link.from === TRIGGER_ID && graph.trigger?.type === UNSUPPORTED);
    if (newerBranch) newerLinks.push(link.from);
    const branching = from !== undefined && BRANCHING.has(from.type);
    if (!newer && branching && link.branch === undefined) {
      add("branchRequired", link.from, `A link out of "${named(link.from)}" needs "yes" or "no".`);
      continue;
    }
    if (!newer && !branching && link.branch !== undefined) {
      add(
        "linkFromBranchless",
        link.from,
        `"${named(link.from)}" has a single path, not "yes" and "no".`,
      );
      continue;
    }
    const slot = `${link.from}\u0000${link.branch ?? ""}`;
    if (!newer && taken.has(slot)) {
      add(
        branching ? "branchTaken" : "tooManyLinks",
        link.from,
        branching
          ? `"${named(link.from)}" has two links for "${link.branch}".`
          : `"${named(link.from)}" has more than one link out.`,
      );
      continue;
    }
    taken.add(slot);
    next.set(link.from, [...(next.get(link.from) ?? []), link.to]);
    previous.set(link.to, [...(previous.get(link.to) ?? []), link.from]);
  }

  // Depth-first, coloured: a step met again while it is still open closes a loop.
  const state = new Map<string, "open" | "done">();
  const order: Array<string> = [];
  let loop = false;
  const visit = (id: string) => {
    state.set(id, "open");
    for (const to of next.get(id) ?? []) {
      const seen = state.get(to);
      if (seen === "open") {
        if (!loop) add("loop", to, `"${named(to)}" leads back to itself.`);
        loop = true;
      } else if (seen === undefined) visit(to);
    }
    state.set(id, "done");
    order.push(id);
  };
  for (const id of [TRIGGER_ID, ...steps.keys()]) {
    if (!state.has(id)) visit(id);
  }
  if (!options.publishing || loop) return problems;

  const newerValue = (step: string, field: string) =>
    add("unsupported", step, `${field} has a value that needs a newer version of Yunoo.`, field);
  if (graph.whileRunning !== undefined && !AUTOMATION_WHILE_RUNNING.is(graph.whileRunning)) {
    newerValue(TRIGGER_ID, "whileRunning");
  }
  for (const from of new Set(newerLinks)) newerValue(from, "branch");
  if (graph.trigger === null) add("noTrigger", TRIGGER_ID, "Choose what starts the automation.");
  else if (graph.trigger.type === UNSUPPORTED) {
    add("unsupported", TRIGGER_ID, "This trigger needs a newer version of Yunoo.");
  } else {
    for (const [field, empty] of triggerRequiredOf(graph.trigger)) {
      if (empty) add("required", TRIGGER_ID, `The trigger needs ${field}.`, field);
    }
    if (
      graph.trigger.type === "issueChanged" &&
      graph.trigger.change !== undefined &&
      !AUTOMATION_ISSUE_CHANGE.is(graph.trigger.change)
    ) {
      newerValue(TRIGGER_ID, "change");
    }
    if (
      graph.trigger.type === "time" &&
      graph.trigger.ifMissed !== undefined &&
      !AUTOMATION_IF_MISSED.is(graph.trigger.ifMissed)
    ) {
      newerValue(TRIGGER_ID, "ifMissed");
    }
    if (
      graph.trigger.type === "webhook" &&
      graph.trigger.signature !== undefined &&
      !AUTOMATION_SIGNATURE_ENCODING.is(graph.trigger.signature.encoding)
    ) {
      newerValue(TRIGGER_ID, "signature.encoding");
    }
    if (
      graph.trigger.type === "scheduledTask" &&
      graph.trigger.schedule !== undefined &&
      scheduledTaskScheduleOf(graph.trigger) === null
    ) {
      newerValue(TRIGGER_ID, "schedule");
    }
  }

  // The steps that run before each one on every path from the trigger: its dominators. Without a
  // loop, reverse post-order visits every step after all of the steps that lead to it.
  const before = new Map<string, ReadonlySet<string>>();
  for (const id of [...order].reverse()) {
    if (id === TRIGGER_ID) {
      before.set(id, new Set());
      continue;
    }
    const reached = (previous.get(id) ?? []).filter((from) => before.has(from));
    if (reached.length === 0) continue;
    const [first, ...rest] = reached.map((from) => new Set([...before.get(from)!, from]));
    before.set(
      id,
      new Set([...first!].filter((dominator) => rest.every((set) => set.has(dominator)))),
    );
  }

  /** The steps `from` leads to, itself included. */
  const reachedFrom = (from: string) => {
    const reached = new Set<string>();
    const queue = [from];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (reached.has(id)) continue;
      reached.add(id);
      queue.push(...(next.get(id) ?? []));
    }
    return reached;
  };
  // A merge waits for an approval on every path, one that time alone never gives, and that a
  // refusal does not lead past.
  const mergeApproved = (merge: string, runsAfter: ReadonlySet<string>) =>
    [...runsAfter].some((id) => {
      const approval = steps.get(id);
      if (approval?.type !== "approval" || approval.onTimeout === "approve") return false;
      const refused = graph.links.find((link) => link.from === id && link.branch === "no")?.to;
      return refused === undefined || !reachedFrom(refused).has(merge);
    });

  for (const step of graph.steps) {
    if (step.type === UNSUPPORTED) {
      add("unsupported", step.id, `"${named(step.id)}" needs a newer version of Yunoo.`);
      continue;
    }
    for (const field of newerSettingsOf(step)) newerValue(step.id, field);
    const runsAfter = before.get(step.id);
    if (
      step.type === "pullRequest" &&
      step.action === "merge" &&
      runsAfter !== undefined &&
      !mergeApproved(step.id, runsAfter)
    ) {
      add(
        "mergeNeedsApproval",
        step.id,
        `"${named(step.id)}" merges only after your approval on every path to it, and one that no answer approves.`,
      );
    }
    if (runsAfter === undefined) {
      add("unreachable", step.id, `Nothing leads to "${named(step.id)}".`);
    }
    for (const [field, empty] of requiredOf(step)) {
      if (empty) add("required", step.id, `"${named(step.id)}" needs ${field}.`, field);
    }
    if (step.type === "condition") {
      for (const [index, rule] of step.rules.entries()) {
        if (!comparesToNoChoice(graph, rule)) continue;
        const field = `rules.${index}.right`;
        add("required", step.id, `"${named(step.id)}" compares to an answer that is gone.`, field);
      }
    }
    if (step.type === "bot") {
      const keys = new Set<string>();
      for (const [index, answer] of (step.answers ?? []).entries()) {
        const field = `answers.${index}`;
        if (keys.has(answer.key)) {
          add("badAnswer", step.id, `"${named(step.id)}" asks for "${answer.key}" twice.`, field);
        }
        keys.add(answer.key);
        // The step's result keeps `uses` for what the bot used.
        if (answer.key === "uses") {
          add(
            "badAnswer",
            step.id,
            `"uses" is kept for what the bot used: name the answer otherwise.`,
            field,
          );
        }
        if (answer.label.trim() === "") {
          add("badAnswer", step.id, `An answer of "${named(step.id)}" has no label.`, field);
        }
        if (answer.kind === "choice" && (answer.choices ?? []).length < 2) {
          add(
            "badAnswer",
            step.id,
            `"${answer.label}" in "${named(step.id)}" needs at least two choices.`,
            field,
          );
        }
      }
    }
    if (graph.trigger !== null && lacksItem(graph.trigger, step)) {
      add(
        "triggerGivesNoItem",
        step.id,
        `"${named(step.id)}" acts on what started the run, which is not ${step.type === "issue" ? "an issue" : "a pull request"}.`,
        step.type,
      );
    }
    const lacking = lacksOf(graph.trigger, step);
    if (lacking.length > 0) {
      const infos = lacking.map((path) => path.join(".")).join(", ");
      add(
        "triggerGivesNoInfo",
        step.id,
        `"${named(step.id)}" uses ${infos}, which the trigger never gives: take it out, or choose another trigger.`,
        JSON.stringify(lacking),
      );
    }
    for (const reference of automationStepValues(step).flatMap(referencesOf)) {
      if (!exists(reference.step)) {
        add(
          "missingReference",
          step.id,
          `"${named(step.id)}" uses "${named(reference.step)}", which is no longer in the graph.`,
          reference.step,
        );
      } else if (runsAfter !== undefined && !runsAfter.has(reference.step)) {
        add(
          "referenceNotBefore",
          step.id,
          `"${named(step.id)}" uses "${named(reference.step)}", which does not run before it on every path.`,
          reference.step,
        );
      } else if (!isAutomationAnswerAsked(graph, reference)) {
        add(
          "missingReference",
          step.id,
          `"${named(step.id)}" uses an answer "${named(reference.step)}" is no longer asked for.`,
          reference.step,
        );
      }
    }
  }
  return problems;
};

const namesOf = (fields: object): ReadonlySet<string> => new Set(Object.keys(fields));
/** What each kind of start gives, by the first word of its path, and which of them hold more. */
const GIVEN_BY_ISSUE = {
  // The description is read apart: no listing gives it.
  names: namesOf({ ...IssueListEntry.fields, body: true }),
  withMore: new Set(["author", "state", "assignees", "labels"]),
};
const GIVEN_BY_PULL_REQUEST = {
  names: namesOf({ ...PullRequestListEntry.fields, body: true }),
  withMore: new Set(["stack", "author", "labels"]),
};
const GIVEN_BY_HAND = {
  names: new Set(["startedBy", "startedAt"]),
  withMore: new Set<string>(),
};
/** When it was to start; or who started it, as it may be run by hand. */
const GIVEN_BY_CLOCK = {
  names: new Set(["scheduledAt", "late", ...GIVEN_BY_HAND.names]),
  withMore: new Set<string>(),
};

/**
 * Whether what starts an automation may give the info at `path`. False only when no run can have
 * it: one that some runs leave empty, or that this version cannot tell, is given.
 */
export const isAutomationStartInfo = (
  trigger: AutomationTrigger | null,
  path: ReadonlyArray<string>,
): boolean => {
  const [name] = path;
  if (name === undefined) return true;
  const given = (() => {
    switch (trigger?.type) {
      case "issueOpened":
      case "issueChanged":
        return GIVEN_BY_ISSUE;
      case "pullRequestOpened":
        return GIVEN_BY_PULL_REQUEST;
      case "manual":
        return GIVEN_BY_HAND;
      case "interval":
      case "time":
        return GIVEN_BY_CLOCK;
      case "webhook":
        // What its service puts in a call is not known here.
        return { names: CALL_FIELDS, withMore: CALL_FIELDS };
      // Not chosen yet, a scheduled task's, or a newer version's.
      default:
        return null;
    }
  })();
  return given === null || (path.length === 1 ? given.names : given.withMore).has(name);
};

/**
 * Whether a step acts on what started the run, when that is no item of its kind: "the one that
 * started it" needs a trigger that brings one.
 */
export const lacksItem = (trigger: AutomationTrigger | null, step: AutomationStep): boolean => {
  if (step.type !== "issue" && step.type !== "pullRequest") return false;
  const brings =
    trigger?.type === "pullRequestOpened"
      ? "pullRequest"
      : trigger?.type === "issueOpened" || trigger?.type === "issueChanged"
        ? "issue"
        : null;
  const target = step.type === "issue" ? step.issue : step.pullRequest;
  return (
    brings !== step.type && referencesOf(target).some((reference) => reference.step === TRIGGER_ID)
  );
};

/** The infos of `trigger` that `step` uses and no run will have, each once. */
const lacksOf = (
  trigger: AutomationTrigger | null,
  step: AutomationStep,
): ReadonlyArray<ReadonlyArray<string>> => {
  // The item it acts on is told by `triggerGivesNoItem`, as a whole.
  const told = !lacksItem(trigger, step)
    ? undefined
    : step.type === "issue"
      ? step.issue
      : step.type === "pullRequest"
        ? step.pullRequest
        : undefined;
  const paths = automationUsedValues(step)
    .filter((value) => value !== told)
    .flatMap(referencesOf)
    .filter(({ step: from, path }) => from === TRIGGER_ID && !isAutomationStartInfo(trigger, path))
    .map(({ path }) => [JSON.stringify(path), path] as const);
  return [...new Map(paths).values()];
};

/**
 * The infos of what starts `graph` that no run will have, by the step that uses them: each would
 * show as nothing, so publishing refuses them. What was published before goes on as it is.
 */
export const automationEmptyInfos = (
  graph: AutomationGraph,
): ReadonlyArray<{ readonly step: string; readonly paths: ReadonlyArray<ReadonlyArray<string>> }> =>
  graph.steps.flatMap((step) => {
    const paths = lacksOf(graph.trigger, step);
    return paths.length === 0 ? [] : [{ step: step.id, paths }];
  });

export const AutomationName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(AUTOMATION_LIMITS.name),
);

/** A published version: it never changes. */
export const AutomationVersionNumber = PositiveInt;

/** How an automation's latest run went. */
export const AutomationLastRun = Schema.Struct({
  /**
   * The engine's status; "stopped" is a run that failed, and "unfinished" a scheduled task's run
   * that sent its prompt to an agent that did not finish. Read as text: a newer one may come.
   */
  status: Schema.String,
  startedAt: IsoDateTime,
  endedAt: Schema.NullOr(IsoDateTime),
  /** What it waits on, or why it stopped. */
  detail: Schema.NullOr(Schema.String),
  /** The run, to open it. */
  runId: Schema.optionalKey(Schema.String),
  /** The title of the step it stopped on; empty when that step has none. */
  failedStep: Schema.optionalKey(Schema.String),
});
export type AutomationLastRun = typeof AutomationLastRun.Type;

export const AutomationSummary = Schema.Struct({
  id: AutomationId,
  name: AutomationName,
  /** Starts runs by itself. Only an automation with a published version can be. */
  enabled: Schema.Boolean,
  /** Null until the first publication. */
  publishedVersion: Schema.NullOr(AutomationVersionNumber),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  /**
   * False while it starts on new items and has not read its project yet: what is created then
   * starts it once it can. Absent for other triggers, and from servers that predate it.
   */
  watching: Schema.optionalKey(Schema.Boolean),
  /**
   * Why it cannot see what it watches: `disconnected`, `unavailable`, `waiting` or `missingState`,
   * read as text. Absent while all is well.
   */
  problem: Schema.optionalKey(Schema.String),
  /**
   * What gives the published version back its starts, while it cannot start: `publish` it again as
   * it is, or `change` it first. `unreadable` when its draft cannot be read either. Read as text.
   */
  cannotStart: Schema.optionalKey(Schema.String),
  /** Publishing it now gives up what came while it could not start. */
  publishGivesUp: Schema.optionalKey(Schema.Boolean),
  /** Not the starts a pause kept, though: those can go once it is on. */
  publishKeepsHeld: Schema.optionalKey(Schema.Boolean),
  /** The runs that cannot go on: the older version they are on cannot run any more. */
  stuckRuns: Schema.optionalKey(
    Schema.Struct({
      runIds: Schema.Array(Schema.String),
      /**
       * What they do to new runs: `queue`, they keep them waiting; `skip`, they have them skipped.
       * Absent when new runs go all the same. Read as text: a newer server may add one.
       */
      holds: Schema.optionalKey(Schema.String),
    }),
  ),
  // What a list shows of it; a server older than these leaves them out.
  /** The type of what starts the version that runs, else the draft's. */
  trigger: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** The types of its steps, each once, in the order of the graph; `bot` for a prompt to a bot. */
  steps: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The bots of this server its steps wake, by id, each once. */
  bots: Schema.optionalKey(Schema.Array(Schema.String)),
  /**
   * Every bot its steps wake, each once, in the order of the steps, with the linked machine it lives
   * on when that is not this server. `bots` stays for the apps that predate it.
   */
  stepBots: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ bot: Schema.String, environment: Schema.optionalKey(Schema.String) }),
    ),
  ),
  /** The space it was made in: it shows there when no bot of this server is in its steps. */
  spaceId: Schema.optionalKey(SpaceId),
  /** The scheduled task it holds, by id. Absent: it holds none. */
  task: Schema.optionalKey(ScheduledTaskId),
  /** The service its trigger watches, by kind (`linear`, `github`), when the server can tell. */
  triggerService: Schema.optionalKey(Schema.String),
  /** The services its issue and pull request steps act on, each once, by kind. */
  stepServices: Schema.optionalKey(Schema.Array(Schema.String)),
  lastRun: Schema.optionalKey(Schema.NullOr(AutomationLastRun)),
  /**
   * The server was off the last time its scheduled task was to run, and the task neither ran nor
   * changed since. What `lastRun` says is older. Absent while a run of it is not over, or stopped
   * on a step.
   */
  missedWhileOff: Schema.optionalKey(Schema.Boolean),
  /** When its time or interval starts it next, while it is on. */
  nextRunAt: Schema.optionalKey(Schema.NullOr(IsoDateTime)),
  /** When it was paused, while it is. */
  pausedAt: Schema.optionalKey(Schema.NullOr(IsoDateTime)),
  /** Starts kept while it was paused for starting too often, waiting for it to be on again. */
  heldStarts: Schema.optionalKey(NonNegativeInt),
  /** It keeps as many as it can: what comes next is read once there is room. */
  heldFull: Schema.optionalKey(Schema.Boolean),
  /**
   * On, but with no room for one more run: `count` wait. `turn` when they wait for the one going
   * on, `blocked` when an error blocks each, so one has to be tried again and finish, or be
   * stopped, `mixed` when some do each. Read as text: any other reads as `mixed`.
   */
  queueFull: Schema.optionalKey(Schema.Struct({ count: NonNegativeInt, by: Schema.String })),
  /** On again, it makes the starts it kept a few at a time: how many an hour at most. */
  releasing: Schema.optionalKey(
    Schema.Struct({
      perHour: NonNegativeInt,
      /** When the last of them goes, unless something else than that pace holds them back. */
      lastAt: Schema.optionalKey(IsoDateTime),
      /**
       * Set while the automations with a bot, all together, started as often in the last hour as
       * this machine lets them: that many.
       */
      machineFull: Schema.optionalKey(NonNegativeInt),
    }),
  ),
  /** A person paused it, not itself: said while starts it kept wait. */
  pausedByPerson: Schema.optionalKey(Schema.Boolean),
  /** Paused with all the others: `automations.resumeAll` turns it on again. */
  pausedTogether: Schema.optionalKey(Schema.Boolean),
  /** Calls its scheduled task accepted and has not sent yet: another start drops them. */
  waitingCalls: Schema.optionalKey(NonNegativeInt),
});
export type AutomationSummary = typeof AutomationSummary.Type;

export const AutomationDraft = Schema.Struct({
  graph: AutomationGraph,
  /** Goes up with each save; a save based on an older one is refused. */
  revision: NonNegativeInt,
  updatedAt: IsoDateTime,
  /** What publishing it would be refused for now. */
  problems: Schema.Array(AutomationProblem),
});
export type AutomationDraft = typeof AutomationDraft.Type;

/** The services of a server's projects, by project and kind (`linear`, `github`). */
export const AutomationProjectServices = Schema.Record(
  Schema.String,
  Schema.Struct({
    issues: Schema.NullOr(Schema.String),
    pullRequests: Schema.NullOr(Schema.String),
  }),
);
export type AutomationProjectServices = typeof AutomationProjectServices.Type;

/** Who may call an automation's address beside its owner's devices. */
export const AutomationInternet = Schema.Struct({
  isOpen: Schema.Boolean,
  /** The owner agreed that calls start it without a signature. */
  allowsUnsigned: Schema.Boolean,
});
export type AutomationInternet = typeof AutomationInternet.Type;

export const Automation = Schema.Struct({
  ...AutomationSummary.fields,
  draft: AutomationDraft,
  /** The graph of `publishedVersion`, which is what runs; null too when it cannot be read. */
  published: Schema.NullOr(AutomationGraph),
  /**
   * The services of the server's projects, and of those its draft names, by kind (`linear`,
   * `github`): the apps it can use, and their logos. A project with none is left out.
   */
  services: Schema.optionalKey(AutomationProjectServices),
  /** For a device that may not read the address too. Absent from a server that cannot open one. */
  internet: Schema.optionalKey(AutomationInternet),
});
export type Automation = typeof Automation.Type;

/** An automation after a change that needs no draft: none is given when it cannot be read. */
export const AutomationChanged = Schema.Struct({
  ...Automation.fields,
  draft: Schema.optionalKey(AutomationDraft),
});
export type AutomationChanged = typeof AutomationChanged.Type;

export const AutomationCreateInput = Schema.Struct({
  name: AutomationName,
  graph: Schema.optionalKey(AutomationGraph),
  /** The space it is made in; the default one when absent. */
  spaceId: Schema.optionalKey(SpaceId),
});
export type AutomationCreateInput = typeof AutomationCreateInput.Type;

export const AutomationGetInput = Schema.Struct({ id: AutomationId });
export type AutomationGetInput = typeof AutomationGetInput.Type;

export const AutomationListInput = Schema.Struct({});
export type AutomationListInput = typeof AutomationListInput.Type;

export const AutomationListResult = Schema.Struct({
  automations: Schema.Array(AutomationSummary),
  /** Every project's services: what a template can use before any automation does. */
  services: Schema.optionalKey(AutomationProjectServices),
  /** No automation runs for now: the engine did not start, and is tried again by itself. */
  stopped: Schema.optionalKey(Schema.Boolean),
});
export type AutomationListResult = typeof AutomationListResult.Type;

export const AutomationsHeldInput = Schema.Struct({});
/**
 * What goes on once the automations of a server that has them off run again. Its scheduled tasks
 * are left out: they run either way.
 */
export const AutomationsHeld = Schema.Struct({
  /** The automations that are on, by name. */
  active: Schema.Array(Schema.Struct({ id: AutomationId, name: Schema.String })),
  /** The runs under way that go on by themselves. */
  unfinishedRuns: NonNegativeInt,
  /** Those that stopped before the end: resumed by a person, or tried again when that is due. */
  pausedRuns: NonNegativeInt,
  /** What had already come in and waited its turn. */
  waitingStarts: NonNegativeInt,
  /** What pausing all of them now does, scheduled tasks included. Absent from older servers. */
  pausing: Schema.optionalKey(
    Schema.Struct({
      /** How many are on. */
      active: NonNegativeInt,
      /** The runs under way: they go to their end. */
      underWay: NonNegativeInt,
      /** What waits its turn, runs and calls: it never starts. */
      waiting: NonNegativeInt,
    }),
  ),
});
export type AutomationsHeld = typeof AutomationsHeld.Type;

export const AutomationsPauseAllInput = Schema.Struct({});
/** How many were on and are paused now: none when they all were already. */
export const AutomationsPaused = Schema.Struct({ paused: NonNegativeInt });
export type AutomationsPaused = typeof AutomationsPaused.Type;

export const AutomationsResumeAllInput = Schema.Struct({});
export const AutomationsResumed = Schema.Struct({
  resumed: NonNegativeInt,
  /** Those that cannot be on any more, such as a one-time task whose date is over: still paused. */
  refused: Schema.Array(Schema.Struct({ id: AutomationId, name: Schema.String })),
});
export type AutomationsResumed = typeof AutomationsResumed.Type;

export const AutomationUpdateDraftInput = Schema.Struct({
  id: AutomationId,
  /** The draft revision this change was made on. */
  revision: NonNegativeInt,
  graph: Schema.optionalKey(AutomationGraph),
  /** The name is not versioned: it changes at once. */
  name: Schema.optionalKey(AutomationName),
});
export type AutomationUpdateDraftInput = typeof AutomationUpdateDraftInput.Type;

/** What a new version gives up of what waits to start the one before: it is never started. */
export const AutomationPublishLoss = Schema.Struct({
  /** The starts that wait and are deleted, calls to its address among them. */
  starts: NonNegativeInt,
  /** The address of its scheduled task is deleted: calls to it start nothing any more. */
  deletesAddress: Schema.Boolean,
  /** More came in that was not read yet, and never will be: nobody can tell how many. */
  isMoreUnread: Schema.Boolean,
});
export type AutomationPublishLoss = typeof AutomationPublishLoss.Type;

/** Of the draft as the server has it, or of the proposal shown as `stamp`. */
export const AutomationPublishLossInput = Schema.Struct({
  id: AutomationId,
  stamp: Schema.optionalKey(Schema.String),
});
export type AutomationPublishLossInput = typeof AutomationPublishLossInput.Type;

/**
 * What the owner agreed to give up: when it would be more by now, nothing is published and an
 * `AutomationLossError` says what it is. Absent from a client that does not ask.
 */
const agreed = Schema.optionalKey(AutomationPublishLoss);

export const AutomationPublishInput = Schema.Struct({
  id: AutomationId,
  /** The version the owner was looking at, null for none: another published since is refused. */
  baseVersion: Schema.NullOr(AutomationVersionNumber),
  /** The draft revision the owner was looking at. */
  revision: NonNegativeInt,
  agreed,
});
export type AutomationPublishInput = typeof AutomationPublishInput.Type;

export const AutomationSetEnabledInput = Schema.Struct({
  id: AutomationId,
  enabled: Schema.Boolean,
  /** Turned back on, what to do with the starts it kept while paused. Absent: `start`. */
  held: Schema.optionalKey(Schema.Literals(["start", "drop"])),
});
export type AutomationSetEnabledInput = typeof AutomationSetEnabledInput.Type;

export const AutomationDeleteInput = Schema.Struct({ id: AutomationId });
export type AutomationDeleteInput = typeof AutomationDeleteInput.Type;

export const AutomationDeleteResult = Schema.Struct({
  /** Runs that were not over and are stopped. The threads of their bots stay. */
  stoppedRuns: NonNegativeInt,
});
export type AutomationDeleteResult = typeof AutomationDeleteResult.Type;

/**
 * What a step writes, with the infos it uses filled in. Lengths are not checked here: whoever
 * corrects one is told what is wrong with each value.
 */
export const AutomationStepValues = Schema.Struct({
  /** The address of the issue or pull request it is about. */
  item: Schema.optionalKey(Schema.String),
  /** The comment, or the description of a new issue. */
  body: Schema.optionalKey(Schema.String),
  issueTitle: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(Schema.String),
  priority: Schema.optionalKey(Schema.String),
  labels: Schema.optionalKey(Schema.Array(Schema.String)),
  assignee: Schema.optionalKey(Schema.String),
});
export type AutomationStepValues = typeof AutomationStepValues.Type;
export type AutomationStepField = keyof AutomationStepValues;

/** The pause a person sees: once the run went on from it, nothing of theirs is taken. */
const AutomationPause = {
  id: AutomationId,
  runId: Schema.String,
  /** The run's `updatedAt` at that pause. */
  pausedAt: Schema.String,
};

export const AutomationStepToFixInput = Schema.Struct(AutomationPause);
export type AutomationStepToFixInput = typeof AutomationStepToFixInput.Type;

/** An issue or a pull request a corrected step may be about. */
export const AutomationFixItem = Schema.Struct({
  /** As its service names it, such as "VEL-52". */
  name: Schema.String,
  title: Schema.String,
  url: Schema.String,
  service: Schema.String,
  isClosed: Schema.optionalKey(Schema.Literal(true)),
});
export type AutomationFixItem = typeof AutomationFixItem.Type;

/** What a failed step was to write, for a person to correct. Secrets are withheld in it. */
export const AutomationStepToFix = Schema.Struct({
  step: AutomationStepId,
  project: Schema.String,
  values: AutomationStepValues,
  /** What `values.item` is now; absent when it could not be read. */
  item: Schema.optionalKey(AutomationFixItem),
  /** A person approved what comes after an earlier step of this run, this one included. */
  isApproved: Schema.optionalKey(Schema.Literal(true)),
});
export type AutomationStepToFix = typeof AutomationStepToFix.Type;

/** An issue or a pull request, by its address, for the step a run is paused on. */
export const AutomationFixItemInput = Schema.Struct({ ...AutomationPause, url: Schema.String });
export type AutomationFixItemInput = typeof AutomationFixItemInput.Type;

/**
 * Why a corrected value is not taken. `hidden`: it still holds what stands for a secret.
 * `notFound`: there is none, or this account does not see it. `otherProject`: it is not in the
 * step's own project. `gone`: the service no longer has it. `unread`: the service did not answer.
 * Read as text: a newer server may add one.
 */
export const AutomationFixProblem = Schema.Struct({
  field: Schema.String,
  code: Schema.String,
});
export type AutomationFixProblem = typeof AutomationFixProblem.Type;

export const AutomationFixItemResult = Schema.Struct({
  item: Schema.NullOr(AutomationFixItem),
  /** With no `item`: the `code` of the problem. */
  problem: Schema.optionalKey(Schema.String),
});
export type AutomationFixItemResult = typeof AutomationFixItemResult.Type;

/** Corrects the step a run is paused on, for this run only, and resumes it there. */
export const AutomationFixStepInput = Schema.Struct({
  ...AutomationPause,
  step: AutomationStepId,
  /** Only what the person changed. */
  values: AutomationStepValues,
});
export type AutomationFixStepInput = typeof AutomationFixStepInput.Type;

export const AutomationFixStepResult = Schema.Struct({
  /** When there is one, nothing was kept and the run is still paused. */
  problems: Schema.Array(AutomationFixProblem),
});
export type AutomationFixStepResult = typeof AutomationFixStepResult.Type;

/** A project's workflow states and labels, for the editor to offer them in a list. */
export const AutomationNamesInput = Schema.Struct({ project: Schema.String });
export type AutomationNamesInput = typeof AutomationNamesInput.Type;

export const AutomationNames = Schema.Struct({
  /** Null when the tracker could not say them: the setting is then typed. */
  states: Schema.NullOr(Schema.Array(Schema.String)),
  labels: Schema.NullOr(Schema.Array(Schema.String)),
});
export type AutomationNames = typeof AutomationNames.Type;

export const AutomationRunNowInput = Schema.Struct({
  id: AutomationId,
  /**
   * The `tryId` of the try the person saw. It runs on that try's issue or pull request, read again
   * now, and once: a run for real since that try refuses it, as does a change to what the
   * automation reads of it. Refused when absent.
   */
  tryId: Schema.optionalKey(Schema.String),
  /**
   * The published version the person saw: another one published meanwhile is a conflict. Refused
   * when absent.
   */
  version: Schema.optionalKey(Schema.Number),
});
export type AutomationRunNowInput = typeof AutomationRunNowInput.Type;

export const AutomationRunNowResult = Schema.Struct({ runId: Schema.String });
export type AutomationRunNowResult = typeof AutomationRunNowResult.Type;

/** A try of a graph: it reads what the steps read and writes nothing. */
export const AutomationTryInput = Schema.Struct({
  id: AutomationId,
  graph: AutomationGraph,
  /** The issue or pull request to try on, by its address; absent, the one a try would choose. */
  item: Schema.optionalKey(Schema.String),
});
export type AutomationTryInput = typeof AutomationTryInput.Type;

/** An issue or pull request a try can run on. */
export const AutomationTryItem = Schema.Struct({
  /** As its tracker names it, such as "VEL-52". */
  name: Schema.String,
  title: Schema.String,
  url: Schema.String,
});
export type AutomationTryItem = typeof AutomationTryItem.Type;

/** What one step did in a try, in the order it came. */
export const AutomationTryStep = Schema.Struct({
  /** A step's id, or `trigger`. */
  step: Schema.String,
  /**
   * `read`: it read the app. `held`: what it would write, not written. `decided`: it chose a path.
   * `skipped`: a try does not run it, as a wait or a workflow. `failed`: it could not.
   */
  outcome: Schema.Literals(["read", "held", "decided", "skipped", "failed"]),
  branch: Schema.optionalKey(AUTOMATION_BRANCH.schema),
  /** What it would write, the item it read, or why it failed. The title of a new issue. */
  text: Schema.optionalKey(Schema.String),
  /** With `failed`, why, for the app to say it in its language. Absent from an older server. */
  failure: Schema.optionalKey(WorkflowStepFailure),
  /** The description of a new issue. */
  body: Schema.optionalKey(Schema.String),
  /** On a step that writes: the issue or pull request it would write on. */
  on: Schema.optionalKey(AutomationTryItem),
  /** The infos it uses that are empty on this item, as `step:path.to.it`. */
  empty: Schema.optionalKey(Schema.Array(Schema.String)),
  /** On a bot's step: the steps after it use the answers it gave the last run. */
  lastAnswers: Schema.optionalKey(Schema.Boolean),
  /**
   * The step whose result it needs and only a run knows, or itself when the ways to it are too
   * many: what it does is not known in advance, and past a condition nothing is shown.
   */
  needs: Schema.optionalKey(Schema.String),
});
export type AutomationTryStep = typeof AutomationTryStep.Type;

export const AutomationTryResult = Schema.Struct({
  /** The item it was tried on, as its tracker names it, such as "VEL-52"; null for none. */
  on: Schema.NullOr(Schema.String),
  /** Its address, for a run for real on the same item. */
  url: Schema.optionalKey(Schema.String),
  /** The items it could be tried on instead, newest first; absent for a trigger with none. */
  items: Schema.optionalKey(Schema.Array(AutomationTryItem)),
  /** The services that did not answer, by kind: what they hold is not among `items`. */
  unanswered: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Those of `unanswered` that asked to wait. */
  waiting: Schema.optionalKey(Schema.Array(Schema.String)),
  steps: Schema.Array(AutomationTryStep),
  /**
   * What each approval met would lead to, refused; absent when a "no" leads to nothing. One that
   * leads to the same as on another way is given once.
   */
  refusals: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        /** The approval's id. */
        step: Schema.String,
        /** The approvals refused on the way to it, in order. Absent from an older server. */
        after: Schema.optionalKey(Schema.Array(Schema.String)),
        steps: Schema.Array(AutomationTryStep),
      }),
    ),
  ),
  /** What a run for real gives back, to do what this try showed. Absent from an older server. */
  tryId: Schema.optionalKey(Schema.String),
});
export type AutomationTryResult = typeof AutomationTryResult.Type;

export const AutomationExamplesInput = Schema.Struct({ id: AutomationId });
export type AutomationExamplesInput = typeof AutomationExamplesInput.Type;

/**
 * What each step gave the last run, by step id, what started it under `trigger`. It can hold
 * private data: it stays on the server that ran it, which never logs it.
 */
export const AutomationExamples = Schema.Struct({
  results: Schema.Record(Schema.String, Schema.Json),
});
export type AutomationExamples = typeof AutomationExamples.Type;

/**
 * A call to an automation's address, as its steps and the owner read it: without the headers that
 * carry a credential or a signature, and with its own address and key masked wherever they appear.
 */
export const AutomationCall = Schema.Struct({
  receivedAt: IsoDateTime,
  method: Schema.String,
  query: Schema.Record(Schema.String, Schema.String),
  /** Names in lower case. */
  headers: Schema.Record(Schema.String, Schema.String),
  /** JSON and forms are read; any other body is its text. */
  body: Schema.Json,
});
export type AutomationCall = typeof AutomationCall.Type;
const CALL_FIELDS = namesOf(AutomationCall.fields);

/** An automation's address. Its path is a secret, so reading it asks what changing it asks. */
export const AutomationHook = Schema.Struct({
  /** After the address of the server: `/api/hooks/...`. */
  path: Schema.String,
  /** Whether a signing key is kept. The key itself is never given back. */
  hasKey: Schema.Boolean,
  /** Whether it is open to the Internet. Absent from a server that cannot open one. */
  internet: Schema.optionalKey(AutomationInternet),
});
export type AutomationHook = typeof AutomationHook.Type;

export const AutomationHookInput = Schema.Struct({ id: AutomationId });
export type AutomationHookInput = typeof AutomationHookInput.Type;

/** Opens an automation's address to the Internet, or closes it. */
export const AutomationSetHookInternetInput = Schema.Struct({
  id: AutomationId,
  isOpen: Schema.Boolean,
  /** The owner's agreement that calls need no signature. Asked for when none is checked. */
  allowsUnsigned: Schema.optionalKey(Schema.Boolean),
});
export type AutomationSetHookInternetInput = typeof AutomationSetHookInternetInput.Type;

/**
 * What the addresses open to the Internet are reached by. One serves them all, and only while an
 * open one can take a call.
 */
export const AutomationInternetDoor = Schema.Struct({
  /** `blocked`: it should be open and is not, for `problem`. It is tried again by itself. */
  state: Schema.Literals(["closed", "opening", "open", "blocked"]),
  /**
   * `tailscaleMissing`, `tailscaleStopped`, `tailscaleTooOld`, `httpsOff`, `funnelNotAllowed`,
   * `notPermitted`, `portsTaken`, `portLost`, `alreadyPublic` (Tailscale opens the whole of this
   * server), `blockedByPolicy` or `failed`. Read as text: a newer server may add one.
   */
  problem: Schema.optionalKey(Schema.String),
  /** Whose policy forbids it. */
  organization: Schema.optionalKey(Schema.String),
  /** What goes before an open address's path: `https://name:port`. Kept while it is blocked. */
  origin: Schema.optionalKey(Schema.String),
  /** The addresses their owner opened, reached or not. Absent until the server has read them. */
  addresses: Schema.optionalKey(
    Schema.Array(Schema.Struct({ id: AutomationId, allowsUnsigned: Schema.Boolean })),
  ),
});
export type AutomationInternetDoor = typeof AutomationInternetDoor.Type;

/** What waiting for one call says: that it waits, then the call, or that none came. */
export const AutomationCallWait = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("waiting"), until: IsoDateTime }),
  Schema.Struct({
    kind: Schema.Literal("received"),
    call: AutomationCall,
    /** By the draft's settings: those on the screen that waits. */
    signature: Schema.Literals(["verified", "invalid", "notChecked"]),
    /**
     * What the call did. An active automation runs its published version on it as on any other;
     * `shown` is a call to one that is not active, which starts nothing.
     */
    outcome: Schema.Literals([
      "started",
      "shown",
      "held",
      "skipped",
      "duplicate",
      "refused",
      "queueFull",
      "failed",
    ]),
    /** Names the call to `automations.keepExample`. Absent for one that cannot be kept. */
    callId: Schema.optionalKey(TrimmedNonEmptyString),
  }),
  Schema.Struct({ kind: Schema.Literal("ended") }),
]);
export type AutomationCallWait = typeof AutomationCallWait.Type;

export const AutomationKeepExampleInput = Schema.Struct({
  id: AutomationId,
  callId: TrimmedNonEmptyString,
});
export type AutomationKeepExampleInput = typeof AutomationKeepExampleInput.Type;

export const AutomationSetHookKeyInput = Schema.Struct({
  id: AutomationId,
  /** Null takes it away, refused while the published version checks signatures. */
  key: Schema.NullOr(TrimmedNonEmptyString.check(Schema.isMaxLength(1_000))),
});
export type AutomationSetHookKeyInput = typeof AutomationSetHookKeyInput.Type;

/** A service or a repository, with `scope` when it is not all that service has in the project. */
const AutomationEventSource = Schema.Struct({
  name: Schema.String,
  scope: Schema.optionalKey(Schema.String),
});

/** Why starts did not happen, as data: a client writes the sentence in its own language. */
export const AutomationEventAbout = Schema.Struct({
  /** Such as `running` or `noLongerMatches`. Read as text: a newer server may add one. */
  code: Schema.String,
  /** The issue or pull request it was about. Absent for a streak of several. */
  item: Schema.optionalKey(AutomationTryItem),
  /** How many the code speaks of: runs waiting, starts in an hour, items read. */
  count: Schema.optionalKey(NonNegativeInt),
  project: Schema.optionalKey(Schema.String),
  /**
   * What the trigger asks for and the item no longer has: `state`, `label`, `author`, `team` or
   * `assignee`, and its name. With `sources`, what it starts on: `issues` or `pullRequests`.
   */
  field: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  /**
   * The one team, Jira project or repository of the service `name` it is about, such as `VEL` or
   * `acme/web`. Absent when it is about all that service has there.
   */
  scope: Schema.optionalKey(Schema.String),
  /** The services or repositories that cannot be read, and those that can: `sources`, `others`. */
  sources: Schema.optionalKey(Schema.Array(AutomationEventSource)),
  others: Schema.optionalKey(Schema.Array(AutomationEventSource)),
  /** The automations that started most in that hour, the most active first. */
  busiest: Schema.optionalKey(
    Schema.Array(Schema.Struct({ name: Schema.String, count: NonNegativeInt })),
  ),
});
export type AutomationEventAbout = typeof AutomationEventAbout.Type;

/** Starts that did not happen, or one row for a streak of them. */
export const AutomationEvent = Schema.Struct({
  /**
   * `skipped`, `missed`, `queueFull`, `cancelled`, `failed`, `refused` (a call turned away),
   * `duplicate` (a call received again) or `recovered` (what it watches is read again). Read as
   * text: a newer server may add one.
   */
  kind: Schema.String,
  /** In English, for a client that does not know the code in `about`. */
  reason: Schema.String,
  /** Absent for one noted by an older server. */
  about: Schema.optionalKey(AutomationEventAbout),
  firstAt: IsoDateTime,
  lastAt: IsoDateTime,
  count: NonNegativeInt,
});
export type AutomationEvent = typeof AutomationEvent.Type;

export const AutomationEventsInput = Schema.Struct({ id: AutomationId });
export type AutomationEventsInput = typeof AutomationEventsInput.Type;

/** The latest first, and only the latest are kept. */
export const AutomationEventsResult = Schema.Struct({ events: Schema.Array(AutomationEvent) });
export type AutomationEventsResult = typeof AutomationEventsResult.Type;

/** What a run did with its steps of one kind, such as three comments. */
export const AutomationRunDid = Schema.Struct({
  /** The first of those steps. */
  step: Schema.String,
  /** The type of the steps, and the action of an issue or pull request step. */
  type: Schema.String,
  action: Schema.optionalKey(Schema.String),
  count: PositiveInt,
  /** What they acted on, when it is one thing. */
  item: Schema.optionalKey(AutomationTryItem),
  /** The state or the priority they set, when it is one. */
  to: Schema.optionalKey(Schema.String),
  /** The id of the bot that did them, when it is one. */
  bot: Schema.optionalKey(Schema.String),
  /** A person said they were done already, where the service could not tell: Yunoo did nothing. */
  isSaidDone: Schema.optionalKey(Schema.Literal(true)),
  /** A person corrected them in this run, after they had failed. */
  isFixed: Schema.optionalKey(Schema.Literal(true)),
});
export type AutomationRunDid = typeof AutomationRunDid.Type;

/** A run, as a line of the history. Its steps are read live, with `workflows.get`. */
export const AutomationHistoryRun = Schema.Struct({
  kind: Schema.Literal("run"),
  runId: Schema.String,
  /** The version that ran, which `automations.run` reads. */
  version: AutomationVersionNumber,
  /** The engine's status. Read as text: a newer one may come. */
  status: Schema.String,
  startedAt: IsoDateTime,
  endedAt: Schema.NullOr(IsoDateTime),
  /** Its turn never came: the automation was paused while it waited. */
  pausedBeforeStart: Schema.optionalKey(Schema.Literal(true)),
  /** When a run that stopped on a step is tried again by itself; null when it waits for a person. */
  resumesAt: Schema.NullOr(IsoDateTime),
  /** The issue or pull request that started it. */
  item: Schema.optionalKey(AutomationTryItem),
  /** The steps it finished, in the order they came. */
  did: Schema.Array(AutomationRunDid),
  /** The step it is on, for a run that goes on or waits. */
  at: Schema.optionalKey(Schema.String),
  /** The type of that step: a wait and an approval both leave the run waiting. */
  atType: Schema.optionalKey(Schema.String),
  /** The step it stopped on, how many times that was tried, and why it failed. */
  failed: Schema.optionalKey(
    Schema.Struct({
      step: Schema.String,
      tries: PositiveInt,
      failure: Schema.optionalKey(WorkflowStepFailure),
    }),
  ),
  /** Why it stopped, in the engine's or the service's own words. */
  detail: Schema.NullOr(Schema.String),
});
export type AutomationHistoryRun = typeof AutomationHistoryRun.Type;

/** Starts that did not happen, as a line of the history. */
export const AutomationHistoryEvent = Schema.Struct({
  kind: Schema.Literal("event"),
  id: Schema.String,
  event: AutomationEvent,
});
export type AutomationHistoryEvent = typeof AutomationHistoryEvent.Type;

export const AutomationHistoryEntry = Schema.Union([AutomationHistoryRun, AutomationHistoryEvent]);
export type AutomationHistoryEntry = typeof AutomationHistoryEntry.Type;

/**
 * Where an entry stands in the history, which goes from the greatest place to the least, compared as
 * text. A page starts and ends on one.
 */
export const automationHistoryPlace = (
  entry:
    | Pick<AutomationHistoryRun, "kind" | "runId" | "startedAt">
    | (Pick<AutomationHistoryEvent, "kind" | "id"> & {
        readonly event: Pick<AutomationHistoryEvent["event"], "lastAt">;
      }),
) =>
  entry.kind === "run"
    ? `${entry.startedAt} run:${entry.runId}`
    : `${entry.event.lastAt} event:${entry.id}`;

const HistoryPlace = Schema.String.check(Schema.isMaxLength(300));

export const AutomationHistoryInput = Schema.Struct({
  id: AutomationId,
  /** `next` of the page before; absent for the latest. */
  before: Schema.optionalKey(HistoryPlace),
  /**
   * The last place of the page, its own entry included. One that no longer fits `limit` gives the
   * first half, and `next` says where the rest starts.
   */
  until: Schema.optionalKey(HistoryPlace),
  limit: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(100))),
});
export type AutomationHistoryInput = typeof AutomationHistoryInput.Type;

/** The latest first. A kind of entry this client does not know is left out, not the page. */
export const AutomationHistoryResult = Schema.Struct({
  entries: ForwardCompatibleUnionArray(AutomationHistoryEntry.members, "kind"),
  /** Where the next page starts; null when nothing more comes, before `until` if there is one. */
  next: Schema.NullOr(Schema.String),
  /**
   * Set once as many starts that did not happen, or calls turned away, are listed as are kept of
   * each: older ones may be gone.
   */
  eventsKept: Schema.optionalKey(PositiveInt),
});
export type AutomationHistoryResult = typeof AutomationHistoryResult.Type;

export const AutomationRunGetInput = Schema.Struct({ id: AutomationId, runId: Schema.String });
export type AutomationRunGetInput = typeof AutomationRunGetInput.Type;

/** What a run was made of: the version that ran, as it was, and what started it. */
export const AutomationRunSource = Schema.Struct({
  version: AutomationVersionNumber,
  /** The version that runs now: another one means the automation changed since. */
  publishedVersion: Schema.NullOr(AutomationVersionNumber),
  graph: AutomationGraph,
  /** What the trigger gave, null for a run that kept none. */
  trigger: Schema.NullOr(Schema.Record(Schema.String, Schema.Json)),
  item: Schema.optionalKey(AutomationTryItem),
  /** Its turn never came: the automation was paused while it waited. */
  pausedBeforeStart: Schema.optionalKey(Schema.Literal(true)),
  /** The steps a person corrected in this run: `graph` has them as corrected. */
  fixed: Schema.optionalKey(Schema.Array(AutomationStepId)),
});
export type AutomationRunSource = typeof AutomationRunSource.Type;

/** What a run gives its steps as the trigger's result. */
export const AutomationRunInput = Schema.Struct({
  trigger: Schema.Record(Schema.String, Schema.Json),
});
export type AutomationRunInput = typeof AutomationRunInput.Type;

const AutomationInboxBase = {
  id: TrimmedNonEmptyString,
  automationId: AutomationId,
  automationName: Schema.String,
  runId: Schema.String,
  step: AutomationStepId,
  createdAt: IsoDateTime,
  /** Set once the owner is done with it, or once nothing can be decided any more. */
  doneAt: Schema.NullOr(IsoDateTime),
};

/** The issue or pull request that started the run, as people name it, with its address. */
export const AutomationInboxAbout = Schema.Struct({
  /** Such as "YB-498" or "acme/web#42". */
  name: Schema.String,
  url: Schema.String,
});
export type AutomationInboxAbout = typeof AutomationInboxAbout.Type;

export const AutomationPausedWorkflow = Schema.Struct({
  workflow: Schema.String,
  runId: Schema.String,
  /** Empty for a step without a name of its own. */
  stepTitle: Schema.String,
});

/** A bot's step of a stopped run, on a linked machine that did not confirm that it stopped. */
export const AutomationMayStillWork = Schema.Struct({
  machine: Schema.String,
  /** Empty for a step without a name of its own. */
  stepTitle: Schema.String,
  /** The machine is not asked to stop it: the turn at work there may be someone else's. */
  notAsked: Schema.optionalKey(Schema.Boolean),
  /** The workflow the step is in, and its run, when the automation's run started one. */
  workflow: Schema.optionalKey(Schema.Struct({ name: Schema.String, runId: Schema.String })),
});

/** A step that tells the owner something. */
export const AutomationInboxMessage = Schema.Struct({
  ...AutomationInboxBase,
  kind: Schema.Literal("message"),
  text: Schema.String,
  about: Schema.optionalKey(AutomationInboxAbout),
  /** The run waits for this linked machine, which is off; stopping the run ends the wait. */
  waitsFor: Schema.optionalKey(Schema.Struct({ machine: Schema.String })),
  /** The step waits for this workflow, paused until a person resumes it. */
  pausedWorkflow: Schema.optionalKey(AutomationPausedWorkflow),
  /** Put away by its owner, it says that the bot has stopped. */
  mayStillWork: Schema.optionalKey(AutomationMayStillWork),
});

/** A step that waits for the owner's approval. */
/** A pull request as an approval showed it: only this commit may be merged. */
export const AutomationMergePin = Schema.Struct({
  url: Schema.String,
  /** Such as `acme/web#42`. */
  name: Schema.String,
  headSha: Schema.String,
});
export type AutomationMergePin = typeof AutomationMergePin.Type;

/** One thing an answer to an approval does to an issue or a pull request. */
export const AutomationInboxChange = Schema.Struct({
  /** A step's action, such as `setState`. Read as text: a newer server may add one. */
  action: Schema.String,
  /**
   * The state, priority, labels or account it sets, the title of the issue it files, the commit it
   * merges; absent for a comment, or while unknown.
   */
  value: Schema.optionalKey(Schema.String),
  /** It goes by what a later step gives, and may come to nothing. */
  unsure: Schema.optionalKey(Schema.Literal(true)),
  /**
   * Why it cannot be made as things are, so that the run stops there: `missingState`,
   * `missingItem`, `notApproved`, `newCommits`, `closed`. Read as text: a newer server may add one.
   */
  blocked: Schema.optionalKey(Schema.String),
  /** The item was so already when the owner was asked. It is made all the same. */
  already: Schema.optionalKey(Schema.Literal(true)),
  /** The step that makes it, whose run says whether it was made; absent from an older server. */
  step: Schema.optionalKey(Schema.String),
});
export type AutomationInboxChange = typeof AutomationInboxChange.Type;

/** An issue an approval changes, as it was when the owner was asked. */
export const AutomationInboxIssue = Schema.Struct({
  /** By kind: `linear`, `github`. */
  tracker: Schema.String,
  /** Such as "VEL-55". */
  name: Schema.String,
  title: Schema.String,
  url: Schema.String,
  changes: Schema.Array(AutomationInboxChange),
});
export type AutomationInboxIssue = typeof AutomationInboxIssue.Type;

/** A bot that works before or after an approval, and the linked machine it lives on. */
export const AutomationInboxBot = Schema.Struct({
  id: Schema.String,
  environment: Schema.optionalKey(Schema.String),
});
export type AutomationInboxBot = typeof AutomationInboxBot.Type;

/** An issue or a pull request an answer changes, or an issue it files. */
export const AutomationInboxTarget = Schema.Struct({
  /** `issue` or `pullRequest`. Read as text: a newer server may add one. */
  kind: Schema.String,
  /** By kind: `linear`, `github`. */
  service: Schema.optionalKey(Schema.String),
  /** Such as "VEL-55"; its address when it could not be read, absent when no step gave it yet. */
  name: Schema.optionalKey(Schema.String),
  title: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
  /** Why it could not be read, by a failure's `trouble`, such as `unavailable`. */
  unread: Schema.optionalKey(Schema.String),
  changes: Schema.Array(AutomationInboxChange),
});
export type AutomationInboxTarget = typeof AutomationInboxTarget.Type;

/**
 * What comes after an answer, by the steps that will run and what the run knows when it asks. With
 * no target and nothing else said, it changes nothing.
 */
export const AutomationInboxAhead = Schema.Struct({
  /** What it changes, in the order of the steps, up to what is not known yet. */
  targets: Schema.Array(AutomationInboxTarget),
  /** The bots and the workflows that may run: what they change is not known. */
  bots: Schema.optionalKey(Schema.Array(AutomationInboxBot)),
  workflows: Schema.optionalKey(Schema.Array(Schema.String)),
  /** It may change more, by a condition or an answer not known yet. */
  more: Schema.optionalKey(Schema.Literal(true)),
  /** It asks the owner again before what comes next. */
  asksAgain: Schema.optionalKey(Schema.Literal(true)),
  /** It may ask the owner again, by a condition not known yet. */
  mayAskAgain: Schema.optionalKey(Schema.Literal(true)),
  /** It may write in the owner's inbox. */
  tells: Schema.optionalKey(Schema.Literal(true)),
  /** As things are, a step fails and the run stops there. */
  stops: Schema.optionalKey(Schema.Literal(true)),
});
export type AutomationInboxAhead = typeof AutomationInboxAhead.Type;

/** A piece of an approval's question. */
export const AutomationQuestionPart = Schema.Struct({
  text: Schema.String,
  /**
   * Who wrote it when the owner did not: `bot`, `issue`, `pullRequest` or `other`. Read as text: a
   * newer server may add one.
   */
  from: Schema.optionalKey(Schema.String),
});
export type AutomationQuestionPart = typeof AutomationQuestionPart.Type;

/** What ends a line of a question, in the owner's words as in a value. */
export const QUESTION_LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/;

/** What numbers a line of a list: a letter, a number, a Roman or a Chinese one. */
const LIST_NUMBER = String.raw`(?:(?!\p{Script=Han})\p{L}|\p{N}+|x{0,3}(?:ix|iv|v?i{1,3}|v|x)|[一二三四五六七八九十]+)`;
/** What opens a line of a list, after any sign: "1.", "ii)", "(a)", "- [x]", "> a)", "一、". */
const LIST_MARKERS = new RegExp(
  String.raw`^(?:[^\p{L}\p{N}]*(?:(?:\[[\p{L} ]?\]|\(${LIST_NUMBER}\)|${LIST_NUMBER}[.)])(?=\s|$)|${LIST_NUMBER}[、．）]))+`,
  "iu",
);

const withoutMarkers = (text: string) => text.replace(LIST_MARKERS, "");

/** Whether the owner wrote words among the parts of a line: a bullet or a number says nothing. */
export const hasOwnerWords = (line: ReadonlyArray<AutomationQuestionPart>) => {
  const runs = [""];
  for (const part of line) {
    if (part.from === undefined) runs.push(`${runs.pop() ?? ""}${part.text}`);
    else runs.push("");
  }
  return runs.some((run) => /\p{L}/u.test(withoutMarkers(run)));
};

/** Whether a line is all the owner's and says something, be it a number, such as "42?". */
export const isOwnerLine = (line: ReadonlyArray<AutomationQuestionPart>) =>
  line.every((part) => part.from === undefined) &&
  /[\p{L}\p{N}]/u.test(withoutMarkers(line.map((part) => part.text).join("")));

/** Several blanks no screen draws as one: they would push the owner's next words out of sight. */
const UNSEEN =
  /[\u00A0\u00AD\u115F\u1160\u1680\u180E\u2000-\u200B\u202F\u205F-\u2064\u2800\u3000\u3164\uFEFF\uFFA0]{3}/;

/**
 * Whether a value holds in a line of the owner's: longer, or with lines of its own, it would hide
 * their words or pass for them. `after` is the rest of the line.
 */
export const fitsInLine = (value: string, after: ReadonlyArray<AutomationQuestionPart>) => {
  const text = value.trim();
  return (
    !QUESTION_LINE_BREAK.test(text) &&
    [...text].length <= valueMost(after) &&
    !UNSEEN.test(text.replaceAll(/[ \t]/g, ""))
  );
};

/** How much of a value a line shows: little before the owner's words, so they are seen too. */
export const valueMost = (after: ReadonlyArray<AutomationQuestionPart>) =>
  hasOwnerWords(after) ? 60 : 200;

/** Who wrote what several parts say together: a bot when one did, being the least sure. */
export const questionOrigin = (parts: ReadonlyArray<AutomationQuestionPart>) => {
  const origins = new Set(parts.flatMap((part) => part.from ?? []));
  const [only = "other"] = origins;
  return origins.size < 2 ? only : origins.has("bot") ? "bot" : "other";
};

/** An approval's question with its title set apart, so no client guesses who wrote a line. */
export const AutomationAsked = Schema.Struct({
  title: Schema.String,
  /** Who wrote the title, when no line has words of the owner's. */
  titleFrom: Schema.optionalKey(Schema.String),
  /** The rest of it; the whole question when the title shows only a part of its line. */
  body: Schema.Array(AutomationQuestionPart),
});
export type AutomationAsked = typeof AutomationAsked.Type;

export const AutomationInboxApproval = Schema.Struct({
  ...AutomationInboxBase,
  kind: Schema.Literal("approval"),
  question: Schema.String,
  /** `question` in parts; absent on one asked before the server kept them. */
  asked: Schema.optionalKey(AutomationAsked),
  approveLabel: Schema.String,
  refuseLabel: Schema.String,
  /** When no answer counts as `onTimeout`; null for no limit. */
  deadline: Schema.NullOr(IsoDateTime),
  /** The answer it takes by itself past `deadline`; absent with no limit or from an older server. */
  onTimeout: Schema.optionalKey(Schema.Literals(["approve", "refuse"])),
  /** How it ended, with `doneAt`. `cancelled`: the run ended before anyone answered. */
  outcome: Schema.NullOr(Schema.Literals(["approved", "refused", "expired", "cancelled"])),
  /** The pull requests an approval lets merge, each at the commit the owner sees. */
  merges: Schema.optionalKey(Schema.Array(AutomationMergePin)),
  about: Schema.optionalKey(AutomationInboxAbout),
  bot: Schema.optionalKey(AutomationInboxBot),
  /** The issues it changes, those known when the owner was asked. */
  issues: Schema.optionalKey(Schema.Array(AutomationInboxIssue)),
  /** Issues may change further, by what comes after it. */
  mayChangeMore: Schema.optionalKey(Schema.Literal(true)),
  /** The bots and the workflows that may run once it is given: what they change is not known. */
  botsAfter: Schema.optionalKey(Schema.Array(AutomationInboxBot)),
  workflowsAfter: Schema.optionalKey(Schema.Array(Schema.String)),
  /** What each answer leads to; absent on one asked before the server said it. */
  ifApproved: Schema.optionalKey(AutomationInboxAhead),
  ifRefused: Schema.optionalKey(AutomationInboxAhead),
});

/**
 * Automations that cannot see what they watch, through one account: one item names them all, and
 * goes once they see again.
 */
export const AutomationInboxFailure = Schema.Struct({
  ...AutomationInboxBase,
  kind: Schema.Literal("failure"),
  /** The tracker or the host, by kind: `linear`, `github`. */
  service: Schema.String,
  /**
   * `disconnected`, `missingTool` (what reads it is not installed), `unavailable` (not
   * answering), `waiting` (asks to wait), `missingState` or
   * `missingLabel` (the state or label the trigger names is gone). Read as text: a newer server
   * may add one.
   */
  trouble: Schema.String,
  /** What they watch: `issues` or `pullRequests`. */
  items: Schema.String,
  projects: Schema.Array(Schema.String),
  automations: Schema.Array(Schema.String),
  /** The state or label that is gone, with `missingState` or `missingLabel`. */
  gone: Schema.optionalKey(Schema.String),
});

/**
 * A run that stopped on a step and waits for the owner: its tries are over, or another one cannot
 * help, as with an account that is not connected. Gone once the run goes on or ends. Runs about no
 * issue nor pull request that stop at one step for one cause are one item: it is about the latest of
 * those that still wait, and goes with the last of them.
 */
export const AutomationInboxRunFailed = Schema.Struct({
  ...AutomationInboxBase,
  kind: Schema.Literal("runFailed"),
  /**
   * It stopped on the description of what started the run, not on a step. `step` then names none:
   * an app from before this field takes no list where it is the trigger.
   */
  onTrigger: Schema.optionalKey(Schema.Literal(true)),
  /** The step's title; empty when it has none. */
  stepTitle: Schema.String,
  /** How many times the step was tried. */
  tries: PositiveInt,
  /** How many runs stopped like this one and were told together; absent for one. */
  passes: Schema.optionalKey(PositiveInt),
  failure: WorkflowStepFailure,
  /** The issue or pull request that started the run. */
  about: Schema.optionalKey(AutomationTryItem),
});

export const AutomationInboxItem = Schema.Union([
  AutomationInboxMessage,
  AutomationInboxApproval,
  AutomationInboxFailure,
  AutomationInboxRunFailed,
]);
export type AutomationInboxItem = typeof AutomationInboxItem.Type;

/** Newest first. A kind this client does not know is left out, not the list. */
export const AutomationInboxList = Schema.Struct({
  items: ForwardCompatibleUnionArray(AutomationInboxItem.members, "kind"),
});
export type AutomationInboxList = typeof AutomationInboxList.Type;

export const AutomationInboxSubscribeInput = Schema.Struct({});

export const AutomationAnswerInput = Schema.Struct({
  id: TrimmedNonEmptyString,
  approve: Schema.Boolean,
});
export type AutomationAnswerInput = typeof AutomationAnswerInput.Type;

export const AutomationInboxDoneInput = Schema.Struct({
  ids: Schema.Array(TrimmedNonEmptyString).check(Schema.isMaxLength(500)),
  /** The owner chose to. Without it, as from an earlier app, they may only have been read. */
  putAway: Schema.optionalKey(Schema.Literal(true)),
});
export type AutomationInboxDoneInput = typeof AutomationInboxDoneInput.Type;

/**
 * What a bot prepared and its owner has not decided on: a change to an automation, or a new one,
 * which is no automation until then.
 */
export const AutomationProposalSummary = Schema.Struct({
  /** The automation's, or the one a new one takes once it is kept. */
  id: AutomationId,
  isNew: Schema.Boolean,
  /** The name it has once applied. */
  name: AutomationName,
  botId: BotId,
  /** Where the bot prepared it; null once that thread was deleted. */
  threadId: Schema.NullOr(ThreadId),
  /** What the bot says of it. A bot's words: text to show, never markup nor a link. */
  message: Schema.NullOr(Schema.String),
  /** What it would apply: given back to apply it, it is refused once the bot has changed it. */
  stamp: Schema.String,
  /** The owner changed the automation since it was started: its bot has to make it again. */
  isStale: Schema.Boolean,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  // As a list shows one, read as text.
  trigger: Schema.NullOr(Schema.String),
  triggerProject: Schema.NullOr(Schema.String),
  /** The types of its steps, each once, in the order of the graph. */
  steps: Schema.Array(Schema.String),
});
export type AutomationProposalSummary = typeof AutomationProposalSummary.Type;

/** How the last proposal for an automation ended. */
export const AutomationProposalEnd = Schema.Struct({
  id: AutomationId,
  botId: BotId,
  threadId: ThreadId,
  /** `applied`, `refused`, or `kept`: a new one the owner took as their own draft. Read as text. */
  outcome: Schema.String,
  at: IsoDateTime,
});
export type AutomationProposalEnd = typeof AutomationProposalEnd.Type;

export const AutomationProposalsSubscribeInput = Schema.Struct({});

export const AutomationProposalList = Schema.Struct({
  proposals: Schema.Array(AutomationProposalSummary),
  /** Those decided in the last thirty days. */
  ended: Schema.Array(AutomationProposalEnd),
});
export type AutomationProposalList = typeof AutomationProposalList.Type;

/** A proposal with what it is compared to. */
export const AutomationProposal = Schema.Struct({
  ...AutomationProposalSummary.fields,
  graph: AutomationGraph,
  /** What publishing it would be refused for now, as far as the server can tell. */
  problems: Schema.Array(AutomationProblem),
  lastTry: Schema.NullOr(Schema.Struct({ at: IsoDateTime, result: AutomationTryResult })),
  /** The automation as it is, whose draft can hold changes of the owner's; null for a new one. */
  automation: Schema.NullOr(Automation),
});
export type AutomationProposal = typeof AutomationProposal.Type;

/** What the owner decides on is what they were shown: `stamp`, as the proposal gave it. */
export const AutomationProposalDecideInput = Schema.Struct({
  id: AutomationId,
  stamp: Schema.String,
});
export type AutomationProposalDecideInput = typeof AutomationProposalDecideInput.Type;

export const AutomationProposalApplyInput = Schema.Struct({
  ...AutomationProposalDecideInput.fields,
  agreed,
});
export type AutomationProposalApplyInput = typeof AutomationProposalApplyInput.Type;

/** "Create with a bot": the bot, and what to automate in the owner's words. */
export const AutomationAskBotInput = Schema.Struct({
  botId: BotId,
  request: TrimmedNonEmptyString.check(Schema.isMaxLength(AUTOMATION_LIMITS.request)),
});
export type AutomationAskBotInput = typeof AutomationAskBotInput.Type;

export const AutomationAskBotResult = Schema.Struct({ threadId: ThreadId });
export type AutomationAskBotResult = typeof AutomationAskBotResult.Type;

/** The bot could not be asked: it has no model that runs, or its thread did not open. */
export class AutomationAskBotError extends Schema.TaggedError<AutomationAskBotError>()(
  "AutomationAskBotError",
  { reason: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return `The bot could not be asked: ${this.reason}`;
  }
}

export class AutomationsDisabledError extends Schema.TaggedError<AutomationsDisabledError>()(
  "AutomationsDisabledError",
  {},
) {
  override get message(): string {
    return "Automations are stopped on this server. A person can restart them on the Automations page.";
  }
}

export class AutomationNotFoundError extends Schema.TaggedError<AutomationNotFoundError>()(
  "AutomationNotFoundError",
  { id: AutomationId },
) {
  override get message(): string {
    return "This automation no longer exists.";
  }
}

export class AutomationGraphError extends Schema.TaggedError<AutomationGraphError>()(
  "AutomationGraphError",
  { problems: Schema.Array(AutomationProblem) },
) {
  override get message(): string {
    return this.problems.map((problem) => problem.message).join(" ");
  }
}

export class AutomationGraphTooLargeError extends Schema.TaggedError<AutomationGraphTooLargeError>()(
  "AutomationGraphTooLargeError",
  { bytes: NonNegativeInt },
) {
  override get message(): string {
    return `This automation is too large to save (${this.bytes} bytes; the most is ${AUTOMATION_LIMITS.graphBytes}).`;
  }
}

/** Someone else saved the draft or published a version since this change was based on them. */
export class AutomationConflictError extends Schema.TaggedError<AutomationConflictError>()(
  "AutomationConflictError",
  /** `proposal`: the bot changed it, or it was decided on, since the owner was shown it. */
  { what: Schema.Literals(["draft", "version", "proposal"]) },
) {
  override get message(): string {
    switch (this.what) {
      case "version":
        return "Another version was published in the meantime. Reload it before applying your changes.";
      case "draft":
        return "This draft was changed elsewhere in the meantime. Reload it before changing it again.";
      case "proposal":
        return "This proposal changed in the meantime. Look at it again before deciding.";
    }
  }
}

export class AutomationNotPublishedError extends Schema.TaggedError<AutomationNotPublishedError>()(
  "AutomationNotPublishedError",
  { id: AutomationId },
) {
  override get message(): string {
    return "Apply the changes once before turning this automation on.";
  }
}

/** The approval was answered, timed out, or its run ended. */
export class AutomationAnswerClosedError extends Schema.TaggedError<AutomationAnswerClosedError>()(
  "AutomationAnswerClosedError",
  { id: Schema.String },
) {
  override get message(): string {
    return "This request was already answered, or no longer waits for an answer.";
  }
}

export class AutomationPausedError extends Schema.TaggedError<AutomationPausedError>()(
  "AutomationPausedError",
  { id: AutomationId },
) {
  override get message(): string {
    return "This automation is paused. Turn it on to run it.";
  }
}

export class AutomationRunError extends Schema.TaggedError<AutomationRunError>()(
  "AutomationRunError",
  {
    problem: Schema.String,
    /**
     * Why a run for real did not start: `tryNeeded`, `tryUsed`, `tryForgotten`, `tryStopped`,
     * `tryOther`, `noLongerSuits`, `itemChanged`, `callGone`, `running`, `queueFull`, `startUnknown`.
     * Why a step was not closed: `stepStarting`; an answer not taken: `cannotGoOn`,
     * `notLoadedYet`. Read as text.
     */
    code: Schema.optionalKey(Schema.String),
    /** Where a service could not be read: why, said in the person's language. */
    trouble: Schema.optionalKey(Schema.Literals(["disconnected", "unavailable", "waiting"])),
    /** That service, such as `github` or `linear`. */
    service: Schema.optionalKey(Schema.String),
    /** With `disconnected`: the tool that reads it is not installed, so there is none to connect. */
    toolMissing: Schema.optionalKey(Schema.Literal(true)),
  },
) {
  override get message(): string {
    return this.problem;
  }
}

/** Publishing would give up more than what its owner agreed to: nothing was published. */
export class AutomationLossError extends Schema.TaggedError<AutomationLossError>()(
  "AutomationLossError",
  { loss: AutomationPublishLoss },
) {
  override get message(): string {
    return "More would be given up than what you were told: nothing was published.";
  }
}

export class AutomationStorageError extends Schema.TaggedError<AutomationStorageError>()(
  "AutomationStorageError",
  {
    operation: Schema.Literals(["read", "write"]),
    cause: Schema.Defect(),
    /** What is stored of it makes no sense to this server: reading it again changes nothing. */
    unreadable: Schema.optionalKey(Schema.Literal(true)),
    /** Only its draft makes no sense: it can start again from the published version. */
    canRestart: Schema.optionalKey(Schema.Literal(true)),
  },
) {
  override get message(): string {
    return `Could not ${this.operation} the automations.`;
  }
}
const isStorageError = Schema.is(AutomationStorageError);
/** Whether what is stored makes no sense to the server: reading it again would change nothing. */
export const isAutomationUnreadable = (error: Parameters<typeof isStorageError>[0]) =>
  isStorageError(error) && error.unreadable === true;
/** Whether its draft can be made anew from the published version, by `automations.restartDraft`. */
export const canRestartAutomation = (error: Parameters<typeof isStorageError>[0]) =>
  isStorageError(error) && error.canRestart === true;

export class AutomationInternetError extends Schema.TaggedError<AutomationInternetError>()(
  "AutomationInternetError",
  {
    /**
     * A problem of `AutomationInternetDoor`, or `needsSignature` and `startsOnNoCall` (nothing for
     * the address to start). Read as text: a newer server may add one.
     */
    problem: Schema.String,
    /** Whose policy forbids it. */
    organization: Schema.optionalKey(Schema.String),
  },
) {
  override get message(): string {
    return `The address stays closed to the Internet (${this.problem}).`;
  }
}

export const AutomationRpcError = Schema.Union([
  AutomationsDisabledError,
  AutomationNotFoundError,
  AutomationGraphError,
  AutomationGraphTooLargeError,
  AutomationConflictError,
  AutomationNotPublishedError,
  AutomationAnswerClosedError,
  AutomationPausedError,
  AutomationRunError,
  AutomationLossError,
  AutomationStorageError,
  EnvironmentAuthorizationError,
]);
