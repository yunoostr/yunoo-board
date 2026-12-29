import { assert, describe, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  Automation,
  AutomationChanged,
  AutomationId,
  type AutomationReference,
  type AutomationGraph,
  AutomationProblem,
  AutomationSummary,
  type AutomationValue,
  AutomationGraph as AutomationGraphSchema,
  automationEmptyInfos,
  automationProblems,
  isAutomationStartedByOthers,
  isAutomationStartInfo,
  scheduledTaskPromptOf,
  scheduledTaskScheduleOf,
  whileRunningOf,
} from "./automation.ts";
import { BotId } from "./bots.ts";

const toJson = Schema.encodeSync(Schema.fromJsonString(AutomationGraphSchema));
const fromJson = Schema.decodeSync(Schema.fromJsonString(AutomationGraphSchema));
const decode = Schema.decodeUnknownSync(AutomationGraphSchema);
const encode = Schema.encodeSync(AutomationGraphSchema);
const decodeProblem = Schema.decodeSync(AutomationProblem);

const text = (value: string) => [{ text: value }];
const ref = (step: string, ...path: Array<string>) => [{ ref: { step, path } }];

const taskGraph = (step = {}, schedule: Schema.Json = { type: "interval", everyMs: 90_000 }) =>
  ({
    trigger: { type: "scheduledTask", schedule },
    steps: [
      {
        id: "prompt",
        title: "Rapport du lundi",
        type: "prompt",
        prompt: "Fais le rapport",
        threadTitle: "Rapport du lundi",
        project: "project-1",
        bot: "hugo",
        threadMode: "fresh_session",
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: "codex", model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
        ...step,
      },
    ],
    links: [{ from: "trigger", to: "prompt" }],
  }) satisfies AutomationGraph;

// Every trigger and step type, as a published version stores it. A version is read again for as
// long as a run may need it: a change that stops one of these from decoding breaks stored data.
const EXAMPLES: ReadonlyArray<AutomationGraph> = [
  { trigger: { type: "manual" }, steps: [], links: [] },
  { trigger: { type: "interval", everyMinutes: 15 }, steps: [], links: [], whileRunning: "queue" },
  {
    trigger: { type: "time", time: "16:00", weekdays: [5], timeZone: "Europe/Paris" },
    steps: [
      {
        id: "changes",
        title: "Des changements visibles ?",
        type: "condition",
        match: "any",
        rules: [
          { left: ref("trigger", "scheduledAt"), operator: "isNotEmpty", right: [] },
          { left: text("3"), operator: "greaterThan", right: text("2") },
        ],
      },
      {
        id: "ask",
        title: "Demander mon accord",
        type: "approval",
        question: text("Écrire aux clients ?"),
        approveLabel: "Écrire",
        refuseLabel: "Attendre",
        timeout: { amount: 2, unit: "days" },
        onTimeout: "refuse",
      },
      { id: "pause", title: "Attendre", type: "wait", duration: { amount: 3, unit: "days" } },
      { id: "tell", title: "Me prévenir", type: "notify", message: text("Prêt.") },
      {
        id: "deploy",
        title: "Déployer",
        type: "workflow",
        workflow: "release",
        payload: [...text("Version du "), ...ref("trigger", "scheduledAt")],
      },
    ],
    links: [
      { from: "trigger", to: "changes" },
      { from: "changes", to: "ask", branch: "yes" },
      { from: "changes", to: "tell", branch: "no" },
      { from: "ask", to: "pause", branch: "yes" },
      { from: "pause", to: "deploy" },
    ],
  },
  taskGraph(),
];

describe("AutomationGraph", () => {
  it("reads back every example as it was stored", () => {
    for (const graph of EXAMPLES) {
      assert.deepStrictEqual(fromJson(toJson(graph)), graph);
      assert.deepStrictEqual(automationProblems(graph, { publishing: true }), []);
    }
  });

  it("keeps a step and a trigger of a type it does not know, and gives them back unchanged", () => {
    const stored = {
      trigger: { type: "emailArrived", app: "gmail", filters: { from: "billing" } },
      steps: [
        {
          id: "hugo",
          title: "Hugo étudie l'issue",
          type: "team",
          teamId: "team-hugo",
          answers: [{ key: "missing", kind: "boolean" }],
        },
      ],
      links: [{ from: "trigger", to: "hugo" }],
    };
    const graph = decode(stored);
    assert.strictEqual(graph.trigger?.type, "unsupported");
    assert.strictEqual(graph.steps[0]?.type, "unsupported");
    assert.deepStrictEqual(encode(graph), stored);
    assert.deepStrictEqual(
      automationProblems(graph, { publishing: false }),
      [],
      "a draft with a newer step still saves",
    );
    assert.deepStrictEqual(
      automationProblems(graph, { publishing: true }).map((problem) => [
        problem.code,
        problem.step,
      ]),
      [
        ["unsupported", "trigger"],
        ["unsupported", "hugo"],
      ],
    );
  });

  it("keeps fields it does not know on the types it knows", () => {
    const stored = {
      trigger: { type: "manual", note: "from a newer client" },
      steps: [
        {
          id: "pause",
          title: "Attendre 3 jours",
          type: "wait",
          duration: { amount: 3, unit: "days", businessDays: true },
          unlessReply: { from: "author" },
        },
      ],
      links: [{ from: "trigger", to: "pause", color: "green" }],
      layout: "vertical",
    };
    assert.deepStrictEqual(encode(decode(stored)), stored);
  });

  it("refuses a known type with a setting it cannot read, rather than keeping it as unknown", () => {
    assert.throws(() =>
      decode({
        trigger: null,
        steps: [{ id: "pause", title: "", type: "wait", duration: { amount: "three" } }],
        links: [],
      }),
    );
    assert.throws(() =>
      decode({
        trigger: null,
        steps: [{ id: "trigger", title: "", type: "wait" }],
        links: [],
      }),
    );
  });

  it("queues events and skips times while a run is not over, unless told", () => {
    assert.strictEqual(whileRunningOf(EXAMPLES[2]!), "skip");
    assert.strictEqual(whileRunningOf(EXAMPLES[1]!), "queue");
    assert.strictEqual(whileRunningOf(EXAMPLES[0]!), "queue");
  });
});

const codes = (graph: AutomationGraph, publishing: boolean) =>
  automationProblems(graph, { publishing }).map(
    (problem) => `${problem.code}:${problem.step}${problem.detail ? `:${problem.detail}` : ""}`,
  );

const notify = (id: string, message: AutomationValue = text("ok")) =>
  ({ id, title: id, type: "notify", message }) as const;

const decodeSummary = Schema.decodeSync(AutomationSummary);
const encodeSummary = Schema.encodeSync(AutomationSummary);
/** As a client that predates them has it. */
const {
  bots: _bots,
  stepBots: _stepBots,
  task: _task,
  waitingCalls: _calls,
  ...olderFields
} = AutomationSummary.fields;
const decodeAsOlder = Schema.decodeSync(Schema.Struct(olderFields));

describe("AutomationSummary", () => {
  const older = {
    id: "a1",
    name: "Report",
    enabled: true,
    publishedVersion: 1,
    createdAt: "2026-12-20T09:00:00.000Z",
    updatedAt: "2026-12-20T09:00:00.000Z",
  };

  it("reads a server that does not say which bots it wakes, which task it holds, nor what waits for it", () => {
    assert.deepStrictEqual<object>(decodeSummary(older), older);
  });

  it("is read by a client that does not know them", () => {
    const newer = {
      ...older,
      bots: ["hugo", "deleted"],
      stepBots: [{ bot: "far", environment: "laptop" }, { bot: "hugo" }, { bot: "deleted" }],
      task: "scheduled-task:1",
      waitingCalls: 2,
    };
    const sent = encodeSummary(decodeSummary(newer));
    assert.deepStrictEqual(sent, newer);
    assert.deepStrictEqual<object>(decodeAsOlder(sent), older);
  });
});

describe("automationProblems", () => {
  it("refuses a loop and a link to a step that is not there, even in a draft", () => {
    assert.deepStrictEqual(
      codes(
        {
          trigger: { type: "manual" },
          steps: [notify("a"), notify("b")],
          links: [
            { from: "trigger", to: "a" },
            { from: "a", to: "b" },
            { from: "b", to: "a" },
          ],
        },
        false,
      ),
      ["loop:a"],
    );
    assert.deepStrictEqual(
      codes(
        {
          trigger: { type: "manual" },
          steps: [notify("a")],
          links: [{ from: "a", to: "gone" }],
        },
        false,
      ),
      ["missingStep:gone"],
    );
  });

  it("links steps to a trigger not chosen yet, and says that alone is missing", () => {
    const draft: AutomationGraph = {
      trigger: null,
      steps: [
        {
          id: "c",
          title: "",
          type: "condition",
          rules: [{ left: ref("trigger", "title"), operator: "isEmpty", right: [] }],
        },
        notify("a", ref("trigger", "title")),
        {
          id: "read",
          title: "",
          type: "issue",
          action: "read",
          project: "p",
          issue: ref("trigger", "url"),
        },
      ],
      links: [
        { from: "trigger", to: "c" },
        { from: "c", to: "a", branch: "yes" },
        { from: "c", to: "read", branch: "no" },
      ],
    };
    assert.deepStrictEqual(codes(draft, false), []);
    assert.deepStrictEqual(codes(draft, true), ["noTrigger:trigger"]);
    // Chosen, it is held to what it gives.
    assert.deepStrictEqual(
      codes({ ...draft, trigger: { type: "issueOpened", project: "p" } }, true),
      [],
    );
    assert.deepStrictEqual(codes({ ...draft, trigger: { type: "manual" } }, true), [
      'triggerGivesNoInfo:c:[["title"]]',
      'triggerGivesNoInfo:a:[["title"]]',
      "triggerGivesNoItem:read:issue",
    ]);
    // What the canvas cannot draw is refused all the same.
    const linked = (...links: AutomationGraph["links"]) =>
      codes({ ...draft, links: [...draft.links, ...links] }, false);
    assert.deepStrictEqual(linked({ from: "a", to: "gone" }), ["missingStep:gone"]);
    assert.deepStrictEqual(linked({ from: "gone", to: "a" }), ["missingStep:gone"]);
    assert.deepStrictEqual(linked({ from: "trigger", to: "a" }), ["tooManyLinks:trigger"]);
    assert.deepStrictEqual(linked({ from: "a", to: "c" }), ["loop:c"]);
  });

  it("gives a condition one link per branch and any other step one link out", () => {
    assert.deepStrictEqual(
      codes(
        {
          trigger: { type: "manual" },
          steps: [{ id: "c", title: "", type: "condition", rules: [] }, notify("a"), notify("b")],
          links: [
            { from: "trigger", to: "c" },
            { from: "c", to: "a" },
            { from: "c", to: "a", branch: "yes" },
            { from: "c", to: "b", branch: "yes" },
            { from: "a", to: "b", branch: "no" },
          ],
        },
        false,
      ),
      ["branchRequired:c", "branchTaken:c", "linkFromBranchless:a"],
    );
  });

  it("saves an incomplete draft and refuses to publish it, naming what is missing", () => {
    const draft: AutomationGraph = {
      trigger: { type: "time", weekdays: [1] },
      steps: [
        { id: "pause", title: "Attendre", type: "wait" },
        notify("tell", []),
        { id: "c", title: "", type: "condition", rules: [{ left: [], right: [] }] },
      ],
      links: [
        { from: "trigger", to: "pause" },
        { from: "pause", to: "tell" },
      ],
    };
    assert.deepStrictEqual(codes(draft, false), []);
    assert.deepStrictEqual(codes(draft, true), [
      "required:trigger:time",
      "required:trigger:timeZone",
      "required:pause:duration",
      "required:tell:message",
      "unreachable:c",
      "required:c:rules.0.left",
      "required:c:rules.0.operator",
      "required:c:rules.0.right",
    ]);
    assert.deepStrictEqual(codes({ ...draft, trigger: null, steps: [], links: [] }, true), [
      "noTrigger:trigger",
    ]);
  });

  it("lets a step use only what runs before it on every path", () => {
    // The twelve-step mockup: two paths join before the deploy step.
    const graph: AutomationGraph = {
      trigger: { type: "manual" },
      steps: [
        notify("plume"),
        {
          id: "c",
          title: "",
          type: "condition",
          rules: [{ left: ref("plume"), operator: "isEmpty", right: [] }],
        },
        notify("notion"),
        notify("slack"),
        notify("deploy", [...ref("plume", "summary"), ...ref("c"), ...ref("notion")]),
        notify("later", ref("gone")),
      ],
      links: [
        { from: "trigger", to: "plume" },
        { from: "plume", to: "c" },
        { from: "c", to: "notion", branch: "yes" },
        { from: "c", to: "slack", branch: "no" },
        { from: "notion", to: "deploy" },
        { from: "slack", to: "deploy" },
        { from: "deploy", to: "later" },
      ],
    };
    assert.deepStrictEqual(codes(graph, false), []);
    assert.deepStrictEqual(codes(graph, true), [
      "referenceNotBefore:deploy:notion",
      "missingReference:later:gone",
    ]);
  });
});

describe("values a newer version added", () => {
  const stored = {
    trigger: { type: "manual" },
    whileRunning: "replace",
    steps: [
      {
        id: "c",
        title: "Une règle",
        type: "condition",
        match: "none",
        rules: [{ left: [{ text: "a" }], operator: "startsWith", right: [{ text: "b" }] }],
      },
      { id: "pause", title: "", type: "wait", duration: { amount: 2, unit: "weeks" } },
      {
        id: "ask",
        title: "",
        type: "approval",
        question: [{ text: "Ok ?" }],
        timeout: { amount: 1, unit: "days" },
        onTimeout: "escalate",
      },
      { id: "odd", title: "", type: "unsupported", note: "a type named unsupported" },
    ],
    links: [
      { from: "trigger", to: "c" },
      { from: "c", to: "pause", branch: "yes" },
      { from: "c", to: "ask", branch: "error" },
    ],
  };

  it("reads them, writes them back as they came, and refuses to publish them", () => {
    const graph = decode(stored);
    assert.deepStrictEqual(encode(graph), stored);
    assert.deepStrictEqual(codes(graph, false), []);
    assert.deepStrictEqual(codes(graph, true), [
      "unsupported:trigger:whileRunning",
      "unsupported:c:branch",
      "unsupported:c:match",
      "unsupported:c:rules.0.operator",
      "unsupported:pause:duration.unit",
      "unsupported:ask:onTimeout",
      "unsupported:odd",
    ]);
    assert.strictEqual(whileRunningOf(graph), "queue");
  });

  it("refuses a rule that compares to an answer its bot can no longer give", () => {
    const comparing = (
      kind: "choice" | "yesNo",
      to: string | AutomationReference,
      operator = "equals",
    ) =>
      automationProblems(
        decode({
          trigger: { type: "manual" },
          steps: [
            {
              id: "study",
              title: "",
              type: "bot",
              bot: "hugo",
              brief: [{ text: "Study it" }],
              answers: [{ key: "pick", label: "Pick", kind, choices: ["Now", "Later"] }],
            },
            {
              id: "check",
              title: "",
              type: "condition",
              rules: [
                {
                  left: [{ ref: { step: "study", path: ["answers", "pick"] } }],
                  operator,
                  right: [typeof to === "string" ? { text: to } : { ref: to }],
                },
              ],
            },
          ],
          links: [
            { from: "trigger", to: "study" },
            { from: "study", to: "check" },
          ],
        }),
        { publishing: true },
      ).map((problem) => [problem.code, problem.step, problem.detail]);
    const gone = [["required", "check", "rules.0.right"]];
    assert.deepStrictEqual(comparing("choice", "Now"), []);
    assert.deepStrictEqual(comparing("choice", "Soon"), gone);
    assert.deepStrictEqual(comparing("choice", ""), gone);
    assert.deepStrictEqual(comparing("choice", "Soon", "isEmpty"), []);
    assert.deepStrictEqual(comparing("choice", "late", "contains"), []);
    assert.deepStrictEqual(comparing("choice", "Soon", "contains"), gone);
    const info = { step: "trigger", path: ["startedBy"] };
    assert.deepStrictEqual(comparing("choice", info), []);
    assert.deepStrictEqual(comparing("yesNo", "true"), []);
    assert.deepStrictEqual(comparing("yesNo", "Now"), gone);
  });

  it("refuses a bot answer that is asked twice, unlabelled, a lone choice, or named uses", () => {
    const graph = decode({
      trigger: { type: "manual" },
      steps: [
        {
          id: "study",
          title: "",
          type: "bot",
          bot: "hugo",
          brief: [{ text: "Study it" }],
          answers: [
            { key: "uses", label: "Uses" },
            { key: "a", label: "A" },
            { key: "a", label: "" },
            { key: "pick", label: "Pick", kind: "choice", choices: ["only"] },
          ],
        },
      ],
      links: [{ from: "trigger", to: "study" }],
    });
    assert.deepStrictEqual(
      automationProblems(graph, { publishing: true })
        .filter((problem) => problem.code === "badAnswer")
        .map((problem) => problem.detail),
      ["answers.0", "answers.2", "answers.2", "answers.3"],
    );
  });

  it("saves a draft where a step of a newer type has several ways out", () => {
    const graph = decode({
      trigger: { type: "manual" },
      steps: [
        { id: "bot", title: "Hugo", type: "team", answers: [] },
        { id: "a", title: "", type: "notify", message: [{ text: "a" }] },
        { id: "b", title: "", type: "notify", message: [{ text: "b" }] },
        { id: "c", title: "", type: "notify", message: [{ text: "c" }] },
      ],
      links: [
        { from: "trigger", to: "bot" },
        { from: "bot", to: "a", branch: "yes" },
        { from: "bot", to: "b", branch: "no" },
        { from: "bot", to: "c" },
      ],
    });
    assert.deepStrictEqual(codes(graph, false), []);
    assert.deepStrictEqual(codes(graph, true), ["unsupported:bot"]);
  });

  it("reads a problem code it does not know", () => {
    const problem = { code: "tooDeep", step: "a", message: "Too deep." };
    assert.deepStrictEqual(decodeProblem(problem), problem);
  });
});

describe("what a newer version wrote, at its limits", () => {
  it("reads a long value it does not know", () => {
    const graph = decode({
      trigger: { type: "manual" },
      steps: [],
      links: [],
      whileRunning: "x".repeat(500),
    });
    assert.strictEqual(graph.whileRunning?.length, 500);
  });

  it("saves a draft whose newer trigger has several ways out", () => {
    const graph = decode({
      trigger: { type: "commentAdded", tracker: "linear" },
      steps: [notify("a"), notify("b")],
      links: [
        { from: "trigger", to: "a", branch: "yes" },
        { from: "trigger", to: "b" },
      ],
    });
    assert.deepStrictEqual(codes(graph, false), []);
    assert.deepStrictEqual(codes(graph, true), ["unsupported:trigger"]);
  });
});

describe("an automation made of a scheduled task", () => {
  const webhook = { type: "webhook", signature: null };

  it("keeps a prompt and a title of any length, and gives the task back as it was", () => {
    const long = "a".repeat(200_000);
    const graph = fromJson(toJson(taskGraph({ prompt: long, threadTitle: long })));
    assert.deepStrictEqual(automationProblems(graph, { publishing: true }), []);
    const [step] = graph.steps;
    const sent = step?.type === "prompt" ? scheduledTaskPromptOf(step) : null;
    assert.strictEqual(sent?.prompt, long);
    assert.strictEqual(sent?.threadTitle, long);
    assert.strictEqual(sent?.bot, "hugo");
  });

  it("says each setting a newer version wrote, which it neither starts nor sends by", () => {
    const graph = decode(taskGraph({ threadMode: "later" }, { type: "lunar" }));
    assert.deepStrictEqual(
      automationProblems(graph, { publishing: true }).map((each) => [
        each.code,
        each.step,
        each.detail,
      ]),
      [
        ["unsupported", "trigger", "schedule"],
        ["unsupported", "prompt", "threadMode"],
      ],
    );
    const [step] = graph.steps;
    assert.isNull(step?.type === "prompt" ? scheduledTaskPromptOf(step) : undefined);
    assert.isNull(
      graph.trigger?.type === "scheduledTask" ? scheduledTaskScheduleOf(graph.trigger) : undefined,
    );
  });

  it("queues calls and skips times, as the task did", () => {
    assert.strictEqual(whileRunningOf(taskGraph()), "skip");
    assert.isFalse(isAutomationStartedByOthers(taskGraph().trigger));
    assert.strictEqual(whileRunningOf(taskGraph({}, webhook)), "queue");
    assert.isTrue(isAutomationStartedByOthers(taskGraph({}, webhook).trigger));
  });
});

describe("Linear and GitHub", () => {
  const LINEAR: AutomationGraph = {
    trigger: { type: "issueOpened", project: "atelier", team: "VEL", state: "Triage" },
    steps: [
      {
        id: "read",
        title: "",
        type: "issue",
        action: "read",
        project: "atelier",
        issue: ref("trigger", "url"),
      },
      {
        id: "ask",
        title: "Poser les questions",
        type: "issue",
        action: "comment",
        project: "atelier",
        issue: ref("trigger", "url"),
        body: text("Pouvez-vous préciser ?"),
      },
      {
        id: "sort",
        title: "Ranger l'issue",
        type: "issue",
        action: "setState",
        project: "atelier",
        issue: ref("trigger", "url"),
        state: "Todo",
      },
    ],
    links: [
      { from: "trigger", to: "read" },
      { from: "read", to: "ask" },
      { from: "ask", to: "sort" },
    ],
  };

  it("reads back an issue automation, with nothing missing", () => {
    assert.deepStrictEqual(fromJson(toJson(LINEAR)), LINEAR);
    assert.deepStrictEqual(codes(LINEAR, true), []);
    assert.strictEqual(whileRunningOf(LINEAR), "queue");
  });

  const merging = (
    approval: Partial<{ onTimeout: string; refusalMerges: boolean }>,
  ): AutomationGraph => ({
    trigger: { type: "pullRequestOpened", project: "atelier" },
    steps: [
      {
        id: "ok",
        title: "",
        type: "approval",
        question: text("Fusionner ?"),
        ...(approval.onTimeout === undefined ? {} : { onTimeout: approval.onTimeout }),
      },
      {
        id: "merge",
        title: "Fusionner",
        type: "pullRequest",
        action: "merge",
        project: "atelier",
        pullRequest: ref("trigger", "url"),
      },
    ],
    links: [
      { from: "trigger", to: "ok" },
      { from: "ok", to: "merge", branch: "yes" },
      ...(approval.refusalMerges === true
        ? [{ from: "ok", to: "merge", branch: "no" } as const]
        : []),
    ],
  });

  it("merges only behind an approval that no answer and no refusal gets past", () => {
    assert.deepStrictEqual(codes(merging({}), true), []);
    assert.deepStrictEqual(codes(merging({ onTimeout: "approve" }), true), [
      "mergeNeedsApproval:merge",
    ]);
    assert.deepStrictEqual(codes(merging({ refusalMerges: true }), true), [
      "mergeNeedsApproval:merge",
    ]);
    const unguarded: AutomationGraph = {
      ...merging({}),
      links: [{ from: "trigger", to: "merge" }],
    };
    assert.deepStrictEqual(codes(unguarded, true), ["unreachable:ok", "mergeNeedsApproval:merge"]);
  });

  it("names the label and assignee changes for what they do: they replace", () => {
    const replacing = (action: string): AutomationGraph =>
      decode({
        trigger: { type: "manual" },
        steps: [
          { id: "a", title: "", type: "issue", action, project: "atelier", issue: text("VEL-1") },
        ],
        links: [{ from: "trigger", to: "a" }],
      });
    assert.deepStrictEqual(codes(replacing("replaceLabels"), true), ["required:a:labels"]);
    assert.deepStrictEqual(codes(replacing("replaceAssignees"), true), ["required:a:assignee"]);
    assert.deepStrictEqual(codes(replacing("setLabels"), true), ["unsupported:a:action"]);
  });

  it("starts on an issue that changes, once it says to what", () => {
    const moved: AutomationGraph = {
      trigger: { type: "issueChanged", project: "atelier", change: "state", to: "Triage" },
      steps: [notify("a")],
      links: [{ from: "trigger", to: "a" }],
    };
    assert.deepStrictEqual(fromJson(toJson(moved)), moved);
    assert.deepStrictEqual(codes(moved, true), []);
    assert.deepStrictEqual(
      codes({ ...moved, trigger: { type: "issueChanged", project: "atelier" } }, true),
      ["required:trigger:change", "required:trigger:to"],
    );
    const newer = decode({ ...moved, trigger: { ...moved.trigger, change: "estimate" } });
    assert.deepStrictEqual(fromJson(toJson(newer)), newer);
    assert.deepStrictEqual(codes(newer, true), ["unsupported:trigger:change"]);
  });

  it("refuses a step on the item that started the run when the trigger brings none of its kind", () => {
    const step = {
      id: "ask",
      title: "",
      type: "issue",
      action: "comment",
      project: "atelier",
      issue: [{ ref: { step: "trigger", path: ["url"] } }],
      body: [{ text: "?" }],
    } as const;
    const graphOf = (trigger: AutomationGraph["trigger"]): AutomationGraph => ({
      trigger,
      steps: [step],
      links: [{ from: "trigger", to: "ask" }],
    });
    const onIssue = graphOf({ type: "issueOpened", project: "atelier" });
    assert.deepStrictEqual(automationProblems(onIssue, { publishing: true }), []);
    for (const trigger of [
      { type: "manual" },
      { type: "time", time: "09:00", timeZone: "Europe/Paris" },
      { type: "pullRequestOpened", project: "atelier" },
    ] as const) {
      assert.deepStrictEqual(
        automationProblems(graphOf(trigger), { publishing: true }).map(
          (problem) => `${problem.code}:${problem.step}:${problem.detail ?? ""}`,
        ),
        ["triggerGivesNoItem:ask:issue"],
      );
    }
  });
});

describe("an answer to a change, read by an app that wants a draft in each", () => {
  const encodeChanged = Schema.encodeSync(Schema.fromJsonString(AutomationChanged));
  const readBefore = Schema.decodeExit(Schema.fromJsonString(Automation));
  const changed: AutomationChanged = {
    id: AutomationId.make("a-1"),
    name: "Sort the issues",
    enabled: true,
    publishedVersion: 1,
    createdAt: "2026-12-28T08:00:00.000Z",
    updatedAt: "2026-12-28T09:00:00.000Z",
    published: null,
  };
  const draft = {
    revision: 2,
    graph: taskGraph(),
    updatedAt: "2026-12-28T09:00:00.000Z",
    problems: [],
  };

  it("is read as before when the draft is there", () => {
    const read = readBefore(encodeChanged({ ...changed, draft }));
    assert.strictEqual(read._tag, "Success");
  });
  it("is refused without a draft, and not shown as an automation with no steps", () => {
    const read = readBefore(encodeChanged(changed));
    assert.strictEqual(read._tag, "Failure");
    assert.include(String(read), "draft");
  });
});

describe("infos that what starts an automation never gives", () => {
  const given = (trigger: AutomationGraph["trigger"], ...paths: ReadonlyArray<string>) =>
    paths.filter((path) => isAutomationStartInfo(trigger, path.split(".")));
  const issue = ["displayKey", "title", "body", "author.login", "labels.name", "state.name"];
  const itself = ["scheduledAt", "late", "startedBy", "startedAt"];

  it("tells what each kind of start gives", () => {
    const all = [...issue, "headBranch", ...itself];
    for (const trigger of [
      { type: "issueOpened", project: "p" },
      { type: "issueChanged", project: "p", change: "state", to: "Triage" },
    ] as const) {
      assert.deepStrictEqual(given(trigger, ...all), issue);
    }
    assert.deepStrictEqual(given({ type: "pullRequestOpened", project: "p" }, ...all), [
      "title",
      "body",
      "author.login",
      "labels.name",
      "headBranch",
    ]);
    for (const trigger of [
      { type: "interval", everyMs: 3_600_000 },
      { type: "time", time: "09:00", timeZone: "Europe/Paris" },
    ] as const) {
      assert.deepStrictEqual(given(trigger, ...all), itself);
    }
    // Nothing plans what a person starts.
    assert.deepStrictEqual(given({ type: "manual" }, ...all), ["startedBy", "startedAt"]);
    // A name is a text: there is nothing in it.
    assert.isFalse(isAutomationStartInfo({ type: "manual" }, ["startedBy", "name"]));
  });

  it("holds back where it cannot tell: a call, no start yet, a scheduled task, a newer one", () => {
    const newer = decode({ trigger: { type: "mailReceived" }, steps: [], links: [] }).trigger;
    const task = decode(taskGraph()).trigger;
    for (const trigger of [null, task, newer]) {
      assert.deepStrictEqual(given(trigger, ...issue), issue);
    }
    assert.deepStrictEqual(
      given({ type: "webhook" }, "body", "body.order.id", "title", "startedAt"),
      ["body", "body.order.id"],
    );
  });

  const notify = (id: string, message: AutomationValue) =>
    ({ id, title: "", type: "notify", message }) as const;

  it("names each of them once by step, and refuses to publish until none is left", () => {
    const graph: AutomationGraph = {
      trigger: { type: "manual" },
      steps: [
        notify("a", [
          ...ref("trigger", "title"),
          ...ref("trigger", "title"),
          ...ref("trigger", "labels", "name"),
        ]),
        notify("b", [...ref("trigger", "startedAt"), ...text("!")]),
      ],
      links: [
        { from: "trigger", to: "a" },
        { from: "a", to: "b" },
      ],
    };
    assert.deepStrictEqual(automationEmptyInfos(graph), [
      { step: "a", paths: [["title"], ["labels", "name"]] },
    ]);
    assert.deepStrictEqual(automationProblems(graph, { publishing: true }), [
      {
        code: "triggerGivesNoInfo",
        step: "a",
        detail: '[["title"],["labels","name"]]',
        message:
          '"a" uses title, labels.name, which the trigger never gives: take it out, or choose another trigger.',
      },
    ]);
    // A draft is saved all the same.
    assert.deepStrictEqual(automationProblems(graph, { publishing: false }), []);
    const onIssue: AutomationGraph = { ...graph, trigger: { type: "issueOpened", project: "p" } };
    assert.deepStrictEqual(automationEmptyInfos(onIssue), [{ step: "b", paths: [["startedAt"]] }]);
    assert.deepStrictEqual(codes(onIssue, true), ['triggerGivesNoInfo:b:[["startedAt"]]']);
    // With no trigger yet, only that is said.
    assert.deepStrictEqual(codes({ ...graph, trigger: null }, true), ["noTrigger:trigger"]);
  });

  it("refuses it wherever a step uses it: a condition, a workflow's data, a brief, a target", () => {
    const title = ref("trigger", "title");
    const branch = ref("trigger", "headBranch");
    const refusedOn = (
      trigger: AutomationGraph["trigger"],
      step: AutomationGraph["steps"][number],
    ) => codes({ trigger, steps: [step], links: [{ from: "trigger", to: step.id }] }, true);
    const rule = { left: title, operator: "equals", right: text("x") } as const;
    for (const step of [
      { id: "a", title: "", type: "condition", rules: [rule] },
      { id: "a", title: "", type: "workflow", workflow: "w", payload: title },
      { id: "a", title: "", type: "bot", bot: BotId.make("hugo"), brief: title },
      { id: "a", title: "", type: "approval", question: title },
    ] as const) {
      assert.deepStrictEqual(refusedOn({ type: "manual" }, step), [
        'triggerGivesNoInfo:a:[["title"]]',
      ]);
    }
    const target = [...text("https://github.com/o/r/issues/"), ...branch];
    const read = { id: "a", title: "", type: "issue", action: "read", project: "p" } as const;
    assert.deepStrictEqual(
      refusedOn({ type: "issueOpened", project: "p" }, { ...read, issue: target }),
      ['triggerGivesNoInfo:a:[["headBranch"]]'],
    );
  });

  it("leaves the item a step acts on to its own problem", () => {
    const comment = (body: AutomationValue): AutomationGraph => ({
      trigger: { type: "manual" },
      steps: [
        {
          id: "ask",
          title: "",
          type: "issue",
          action: "comment",
          project: "p",
          issue: ref("trigger", "url"),
          body,
        },
      ],
      links: [{ from: "trigger", to: "ask" }],
    });
    assert.deepStrictEqual(automationEmptyInfos(comment(text("?"))), []);
    assert.deepStrictEqual(
      automationProblems(comment(text("?")), { publishing: true }).map(({ code }) => code),
      ["triggerGivesNoItem"],
    );
    assert.deepStrictEqual(automationEmptyInfos(comment(ref("trigger", "body"))), [
      { step: "ask", paths: [["body"]] },
    ]);
    assert.deepStrictEqual(codes(comment(ref("trigger", "body")), true), [
      "triggerGivesNoItem:ask:issue",
      'triggerGivesNoInfo:ask:[["body"]]',
    ]);
  });

  it("looks only at the settings a step goes by", () => {
    const title = ref("trigger", "title");
    const empty = (step: AutomationGraph["steps"][number]) =>
      automationEmptyInfos({
        trigger: { type: "manual" },
        steps: [step],
        links: [{ from: "trigger", to: step.id }],
      }).length > 0;
    const issue = { id: "a", title: "", type: "issue", project: "p", body: title } as const;
    assert.isTrue(empty({ ...issue, action: "comment" }));
    // Its action was changed: the text stays in the step, and no field shows it.
    assert.isFalse(empty({ ...issue, action: "setState" }));
    assert.isTrue(empty({ ...issue, body: [], issueTitle: title, action: "create" }));
    assert.isFalse(empty({ ...issue, body: [], issueTitle: title, action: "comment" }));
    assert.isTrue(empty({ ...issue, body: [], assignee: title, action: "replaceAssignees" }));
    assert.isFalse(empty({ ...issue, body: [], assignee: title, action: "comment" }));
    const pull = { id: "a", title: "", type: "pullRequest", project: "p", body: title } as const;
    assert.isTrue(empty({ ...pull, action: "comment" }));
    assert.isFalse(empty({ ...pull, action: "merge" }));
    const rule = (operator: "equals" | "isEmpty" | "isNotEmpty", left: AutomationValue) =>
      empty({
        id: "a",
        title: "",
        type: "condition",
        rules: [{ left, operator, right: title }],
      });
    assert.isTrue(rule("equals", ref("trigger", "startedAt")));
    for (const operator of ["isEmpty", "isNotEmpty"] as const) {
      assert.isFalse(rule(operator, ref("trigger", "startedAt")));
      assert.isTrue(rule(operator, title));
    }
  });
});
