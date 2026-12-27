// How an automation is written, for a bot that writes one: model-facing text, given on demand and
// in the refusals, never in the tool's own description.
import {
  AUTOMATION_CHOICES,
  AUTOMATION_LIMITS,
  type AutomationStepType,
  type AutomationTriggerType,
} from "@yunoo/contracts";
import type * as Schema from "effect/Schema";

export type AutomationFormat = {
  readonly does: string;
  /** Each field but `id`, `title` and `type`, and what it takes. */
  readonly fields: Readonly<Record<string, string>>;
  /** The paths into its result that later steps can use. */
  readonly gives: string;
  readonly example: { readonly [field: string]: Schema.Json };
};

const oneOf = (choices: ReadonlyArray<string>) => choices.join(" | ");
const parts = (what: string) => `${what}, as parts`;
const DURATION = `{"amount": 2, "unit": ${oneOf(AUTOMATION_CHOICES.unit)}}`;
const PROJECT = "required: a project's id";
const ISSUE_GIVES =
  "title, body, displayKey, url, author.login, labels.name, state.name, assignees.login";
const PULL_REQUEST_GIVES = "title, body, url, author.login, labels.name, headBranch";
const fromTrigger = (...path: ReadonlyArray<string>) => ({ ref: { step: "trigger", path } });

// A scheduled task's start and step are left out: a bot writes one with `schedule_task`.

/** What every format goes by. */
export const FORMAT_RULES = [
  'A value "as parts" is a list of texts and infos of earlier steps: [{"text": "New: "}, {"ref": {"step": "trigger", "path": ["title"]}}]. "a.b" in `gives` is the path ["a", "b"].',
  "A step only uses infos of steps that run before it on every path, or of the trigger.",
  'A step has one link out. A condition and an approval have two, with `branch` "yes" and "no"; a path may simply end.',
  `A step's id is yours: 1 to 40 letters, digits, "_" or "-". Its title, ${AUTOMATION_LIMITS.title} characters at most, is what the owner reads.`,
  "A merge needs an approval before it on every path.",
  'whileRunning, when it starts while a run is not over: "skip", "queue" or "parallel". Without it, events queue and times skip.',
];

export const START_FORMATS: Readonly<
  Record<Exclude<AutomationTriggerType, "scheduledTask">, AutomationFormat>
> = {
  manual: { does: "The owner starts it.", fields: {}, gives: "", example: { type: "manual" } },
  interval: {
    does: "Every so often.",
    fields: { everyMinutes: "required: a whole number of minutes" },
    gives: "",
    example: { type: "interval", everyMinutes: 60 },
  },
  time: {
    does: "At a time of day.",
    fields: {
      time: 'required: "09:00", on the 24-hour clock',
      weekdays: "a list of days, 0 for Sunday; every day without it",
      timeZone: 'required: an IANA zone, as "Europe/Paris"',
      ifMissed: `${oneOf(AUTOMATION_CHOICES.ifMissed)}, for a time the server was off; run without it`,
    },
    gives: "",
    example: { type: "time", time: "09:00", weekdays: [1, 2], timeZone: "Europe/Paris" },
  },
  issueOpened: {
    does: "A new issue of the project's tracker (Linear, GitHub, Jira). The filters all have to hold.",
    fields: {
      project: PROJECT,
      team: "a Linear team's key or a GitHub repository",
      state: 'the name of the state it is in, as "Triage"',
      labels: "a list of names it must all carry",
      author: "a login",
    },
    gives: ISSUE_GIVES,
    example: { type: "issueOpened", project: "project-id", state: "Triage" },
  },
  issueChanged: {
    does: "An issue moves to a state, gets a label or is assigned.",
    fields: {
      project: PROJECT,
      change: `required: ${oneOf(AUTOMATION_CHOICES.issueChange)}`,
      to: "required: the name of that state or label, or a login",
      team: "a Linear team's key or a GitHub repository",
    },
    gives: ISSUE_GIVES,
    example: { type: "issueChanged", project: "project-id", change: "state", to: "Triage" },
  },
  pullRequestOpened: {
    does: "A new pull request of the project's repository.",
    fields: {
      project: PROJECT,
      labels: "a list of names it must all carry",
      author: "a login",
    },
    gives: PULL_REQUEST_GIVES,
    example: { type: "pullRequestOpened", project: "project-id" },
  },
  webhook: {
    does: "Another service calls its address. The address and the signing key are secrets you cannot read: the owner finds them in the app.",
    fields: {
      verifySignature: "true refuses a call not signed with the owner's key",
      signature: `{"header": name, "encoding": ${oneOf(AUTOMATION_CHOICES.signatureEncoding)}, "prefix"?: text}; not for GitHub, Stripe or Standard Webhooks, which are known`,
      ignoreDuplicates: "false starts again on the same call",
    },
    gives: 'body and what the service puts in it, as ["body", "order", "id"]',
    example: { type: "webhook" },
  },
};

export const STEP_FORMATS: Readonly<
  Record<Exclude<AutomationStepType, "prompt">, AutomationFormat>
> = {
  condition: {
    does: 'Goes on by "yes" when its rules hold, else by "no".',
    fields: {
      match: `${oneOf(AUTOMATION_CHOICES.match)} of the rules; all without it`,
      rules: `required: a list of {"left": parts, "operator": ${oneOf(AUTOMATION_CHOICES.operator)}, "right": parts}. "right" is [] for isEmpty and isNotEmpty. A yesNo answer is "true" or "false"`,
    },
    gives: "",
    example: {
      id: "urgent",
      title: "Is it urgent?",
      type: "condition",
      rules: [
        {
          left: [fromTrigger("labels", "name")],
          operator: "contains",
          right: [{ text: "urgent" }],
        },
      ],
    },
  },
  wait: {
    does: "Waits.",
    fields: { duration: `required: ${DURATION}` },
    gives: "",
    example: { id: "pause", title: "", type: "wait", duration: { amount: 2, unit: "hours" } },
  },
  notify: {
    does: "Sends the owner a message in the app.",
    fields: { message: parts("required: the message") },
    gives: "",
    example: {
      id: "tell",
      title: "Tell me",
      type: "notify",
      message: [{ text: "New: " }, fromTrigger("title")],
    },
  },
  approval: {
    does: 'Asks the owner, and waits: "yes" when approved, "no" when refused.',
    fields: {
      question: parts("required: the question"),
      approveLabel: "the text of that button",
      refuseLabel: "the text of that button",
      timeout: `${DURATION}; it waits for good without it`,
      onTimeout: `${oneOf(AUTOMATION_CHOICES.onTimeout)}; refuse without it`,
    },
    gives: "",
    example: {
      id: "agree",
      title: "Ask me",
      type: "approval",
      question: [{ text: "Go on with " }, fromTrigger("title"), { text: "?" }],
    },
  },
  workflow: {
    does: "Runs a TypeScript workflow of this server, by its name.",
    fields: {
      workflow: "required: its name",
      payload: parts("what it is started with, JSON or text"),
    },
    gives: "value",
    example: { id: "report", title: "", type: "workflow", workflow: "report" },
  },
  issue: {
    does: "Reads, changes or files an issue of the project's tracker.",
    fields: {
      action: `required: ${oneOf(AUTOMATION_CHOICES.issueAction)}. replaceLabels and replaceAssignees take away those it had`,
      project: PROJECT,
      issue: parts("required but for create: its address"),
      body: parts("for comment, required; for create, the description"),
      issueTitle: parts("for create, required"),
      state: "for setState, required: the state's name",
      priority: `for setPriority, required: ${oneOf(AUTOMATION_CHOICES.priority)}`,
      labels: "for replaceLabels, required, and create: a list of names",
      assignee: parts("for replaceAssignees, required: a login"),
    },
    gives: `read: ${ISSUE_GIVES}. create: url`,
    example: {
      id: "ask",
      title: "Ask the questions",
      type: "issue",
      action: "comment",
      project: "project-id",
      issue: [fromTrigger("url")],
      body: [{ text: "What is missing?" }],
    },
  },
  bot: {
    does: "Gives a bot a job in a new thread and waits for its answers. Ask for each answer a later step needs, and let that step write: the brief says to change and post nothing.",
    fields: {
      bot: "required: its id",
      brief: parts("required: what it has to do"),
      answers: `a list of {"key": a name, "label": text, "kind"?: ${oneOf(AUTOMATION_CHOICES.answerKind)}, "choices"?: a list of texts for choice, "mayBeEmpty"?: true}; text without kind`,
      project: "one of the bot's projects; its first without it",
      runtimeMode: `${oneOf(AUTOMATION_CHOICES.runtimeMode)}: only narrows the bot's own`,
      timeout: `${DURATION}; an hour without it`,
      environment: "the linked machine it lives on",
    },
    gives: 'answers.<key>, as ["answers", "missing"]',
    example: {
      id: "study",
      title: "Study the issue",
      type: "bot",
      bot: "bot-id",
      brief: [
        { text: "Study this issue: " },
        fromTrigger("url"),
        { text: ". Is something missing to handle it? Change and post nothing." },
      ],
      answers: [
        { key: "missing", label: "Something is missing", kind: "yesNo" },
        { key: "questions", label: "Questions to ask", mayBeEmpty: true },
      ],
    },
  },
  pullRequest: {
    does: "Reads, comments on, labels or merges a pull request of the project's repository.",
    fields: {
      action: `required: ${oneOf(AUTOMATION_CHOICES.pullRequestAction)}`,
      project: PROJECT,
      pullRequest: parts("required: its address"),
      body: parts("for comment, required"),
      labels: "for label, required: a list of names to add",
      mergeMethod: `for merge: ${oneOf(AUTOMATION_CHOICES.mergeMethod)}`,
    },
    gives: `read: ${PULL_REQUEST_GIVES}`,
    example: {
      id: "post",
      title: "Post the review",
      type: "pullRequest",
      action: "comment",
      project: "project-id",
      pullRequest: [fromTrigger("url")],
      body: [{ text: "Thank you!" }],
    },
  },
};

const formatIn = (formats: Readonly<Record<string, AutomationFormat>>, type: string) =>
  Object.hasOwn(formats, type) ? formats[type] : undefined;
export const startFormat = (type: string) => formatIn(START_FORMATS, type);
export const stepFormat = (type: string) => formatIn(STEP_FORMATS, type);

/** The fields of a format on one line, for a refusal to say what was expected. */
export const fieldsText = (type: string, { fields }: AutomationFormat) => {
  const all = Object.entries(fields).map(([name, takes]) => `${name} (${takes})`);
  return `${type} takes ${all.length === 0 ? "no field" : all.join("; ")}.`;
};
