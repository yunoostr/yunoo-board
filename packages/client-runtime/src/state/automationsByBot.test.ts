import {
  AutomationId,
  type AutomationInboxItem,
  type AutomationSummary,
  BotId,
  type EnvironmentId,
  type WorkflowQuestion,
  type WorkflowRun,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { codeWorkflows } from "../workflows.ts";
import {
  automationBots,
  automationCall,
  automationHold,
  automationsByBot,
  botThatWaits,
  callsOnce,
  codeWorkflowCalls,
  filterAutomationsByBot,
  heldAutomationRuns,
  isSameHeldRuns,
  type KnownBots,
  nameUnderBot,
  needsChange,
} from "./automationsByBot.ts";
import type { ShownBot } from "./shownBots.ts";

const mac = "mac" as EnvironmentId;
const vps = "vps" as EnvironmentId;
const away = "away" as EnvironmentId;

const automation = (id: string, extra: Partial<AutomationSummary> = {}): AutomationSummary => ({
  id: AutomationId.make(id),
  name: id,
  enabled: true,
  publishedVersion: 1,
  createdAt: "2026-12-20T09:00:00.000Z",
  updatedAt: "2026-12-20T09:00:00.000Z",
  ...extra,
});
const on = (environmentId: EnvironmentId, id: string, extra?: Partial<AutomationSummary>) => ({
  environmentId,
  automation: automation(id, extra),
});
const bot = (id: string): ShownBot => ({
  id: BotId.make(id),
  name: id,
  role: "",
  picture: { kind: "yunoo", color: "#e9e4da", accessory: "beret" },
  projects: [],
  updatedAt: "2026-12-20T09:00:00.000Z",
});
const known: KnownBots = {
  entries: [
    { environmentId: mac, bot: bot("lea") },
    { environmentId: mac, bot: bot("hugo") },
    { environmentId: vps, bot: bot("hugo") },
  ],
  read: [mac, vps],
};
const said = ({ rest, sections }: ReturnType<typeof automationsByBot>) => ({
  sections: sections.map((section) => [
    section.kind === "bot"
      ? `${section.found.state} ${section.found.environmentId}/${section.found.botId}`
      : section.kind,
    ...section.entries.map((entry) => entry.automation.id),
  ]),
  rest: rest.map((entry) => entry.automation.id),
});

describe("automationsByBot", () => {
  it("puts each once under its first bot, in the owner's order, then the deleted and none", () => {
    const list = automationsByBot(
      [
        on(mac, "none", { stepBots: [] }),
        on(mac, "gone", { stepBots: [{ bot: "old" }] }),
        on(mac, "away", { stepBots: [{ bot: "zoe", environment: away }] }),
        on(mac, "far", { stepBots: [{ bot: "hugo", environment: vps }] }),
        on(mac, "both", { stepBots: [{ bot: "hugo" }, { bot: "lea" }] }),
        on(mac, "lea", { stepBots: [{ bot: "lea" }] }),
        // The machine that runs it may name itself.
        on(vps, "own", { stepBots: [{ bot: "hugo", environment: vps }] }),
        on(mac, "last", { stepBots: [{ bot: "hugo" }] }),
      ],
      known,
    );
    expect(said(list)).toEqual({
      sections: [
        ["known mac/lea", "lea"],
        ["known mac/hugo", "both", "last"],
        ["known vps/hugo", "far", "own"],
        ["unknown away/zoe", "away"],
        ["deleted", "gone"],
        ["none", "none"],
      ],
      rest: [],
    });
    expect(said(filterAutomationsByBot(list, (each) => each.automation.id === "far"))).toEqual({
      sections: [["known vps/hugo", "far"]],
      rest: [],
    });
  });

  it("never says an automation has no bot when its older server does not tell", () => {
    const old = [
      on(mac, "silent", { steps: ["bot"] }),
      on(mac, "far or not chosen", { steps: ["bot"], bots: [] }),
      on(mac, "very old", { bots: [] }),
    ];
    const list = automationsByBot(
      [
        ...old,
        on(mac, "named", { steps: ["bot"], bots: ["hugo"] }),
        on(mac, "none", { steps: ["notify"], bots: [] }),
      ],
      known,
    );
    expect(said(list)).toEqual({
      sections: [
        ["known mac/hugo", "named"],
        ["none", "none"],
      ],
      rest: ["silent", "far or not chosen", "very old"],
    });
    expect(automationBots(on(mac, "draft", { steps: ["bot"], stepBots: [], bots: [] }))).toEqual(
      [],
    );
  });

  it("does not hold a bot to be deleted before its machine has sent its list", () => {
    const list = automationsByBot([on(mac, "a", { stepBots: [{ bot: "old" }] })], {
      entries: known.entries,
      read: [vps],
    });
    expect(said(list).sections).toEqual([["unknown mac/old", "a"]]);
  });

  it("has no section while no automation has a bot", () => {
    const entries = [on(mac, "a", { stepBots: [] }), on(vps, "b", { steps: ["bot"] })];
    expect(automationsByBot(entries, known)).toEqual({ sections: [], rest: entries });
  });
});

it.each([
  ["Hugo: weekly report", "Weekly report"],
  ["hugo : weekly report", "Weekly report"],
  ["Hugo：週報", "週報"],
  ["Hugo - weekly report", "Weekly report"],
  ["Hugo – écrire à Léa", "Écrire à Léa"],
  ["Hugo: iPhone backup", "iPhone backup"],
  ["Hugo-Marie: report", "Hugo-Marie: report"],
  ["Hugo's report", "Hugo's report"],
  ["Hugolin: report", "Hugolin: report"],
  ["Ask Hugo: report", "Ask Hugo: report"],
  ["Hugo:", "Hugo:"],
  ["Hugo", "Hugo"],
])("shows %j as %j under Hugo", (name, shown) => {
  expect(nameUnderBot(name, "Hugo", "fr")).toBe(shown);
});

/** A run's status as the engine gives it, in the summary of its automation. */
const run = (status: WorkflowRun["status"] | "unfinished", detail: string | null = null) => ({
  status,
  startedAt: "2026-12-20T09:00:00.000Z",
  endedAt: null,
  detail,
});
const base = {
  id: "i",
  automationId: AutomationId.make("a"),
  automationName: "a",
  runId: "r",
  step: "close",
  createdAt: "2026-12-20T09:00:00.000Z",
};
/** What the inbox gets once a step has used up its tries, or another one cannot help. */
const failedRun = (doneAt: string | null = null): AutomationInboxItem => ({
  ...base,
  kind: "runFailed",
  stepTitle: "Close it",
  tries: 1,
  failure: { code: "missingItem", fixable: true },
  doneAt,
});
const approval = (outcome: "approved" | null): AutomationInboxItem => ({
  ...base,
  kind: "approval",
  question: "Close it?",
  approveLabel: "Yes",
  refuseLabel: "No",
  deadline: null,
  outcome,
  doneAt: null,
});

it.each<
  [
    string,
    Partial<AutomationSummary>,
    ReadonlyArray<AutomationInboxItem>,
    "input" | "failed" | null,
  ]
>([
  ["waits for an approval", { lastRun: run("waiting") }, [approval(null)], "input"],
  ["waits while paused", { enabled: false }, [approval(null)], "input"],
  ["was approved", { lastRun: run("running") }, [approval("approved")], null],
  ["blocked on a step", { lastRun: run("paused") }, [failedRun()], "failed"],
  // An older run stays blocked while the newest goes on.
  ["blocked before", { lastRun: run("running") }, [failedRun()], "failed"],
  ["both", { lastRun: run("paused") }, [failedRun(), approval(null)], "input"],
  // The engine tells the inbox only once it no longer tries by itself.
  ["tries again by itself", { lastRun: run("paused") }, [], null],
  ["was tried again", { lastRun: run("running") }, [failedRun("2026-12-20T10:00:00.000Z")], null],
  ["at work", { lastRun: run("running") }, [], null],
  ["waits for an agent", { lastRun: run("waiting", "agent review") }, [], null],
  ["its agent asks in its thread", { lastRun: run("waiting", "asks review") }, [], "input"],
  ["asked before it stopped", { lastRun: run("stopped", "asks review") }, [], "failed"],
  [
    "asks after another was blocked",
    { lastRun: run("waiting", "asks review") },
    [failedRun()],
    "input",
  ],
  ["asks while paused", { enabled: false, lastRun: run("waiting", "asks review") }, [], "input"],
  ["stopped on an error", { lastRun: run("stopped") }, [], "failed"],
  ["left unfinished", { lastRun: run("unfinished") }, [], "failed"],
  ["cannot start", { cannotStart: "publish" }, [], "failed"],
  ["lost its account", { problem: "disconnected" }, [], "failed"],
  ["service silent for now", { problem: "unavailable" }, [], null],
  ["paused after an error", { enabled: false, lastRun: run("stopped") }, [], null],
  ["paused with a blocked run", { enabled: false, lastRun: run("paused") }, [failedRun()], null],
  ["went well", { lastRun: run("completed") }, [], null],
])("calls for its owner or not: %s", (_name, extra, items, call) => {
  const waits = { inbox: items.map((item) => ({ environmentId: mac, item })), runs: new Map() };
  expect(automationCall(on(mac, "a", extra), waits)).toBe(call);
  // Two machines can have an automation of one id.
  if (items.length > 0) expect(automationCall(on(vps, "a"), waits)).toBeNull();
});

const codeRun = (
  runId: string,
  status: WorkflowRun["status"],
  extra: Partial<WorkflowRun> = {},
): WorkflowRun => ({
  runId,
  workflow: "w",
  version: 1,
  title: "w",
  status,
  detail: null,
  result: null,
  pauses: status === "paused" ? 1 : 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: "2026-12-20T09:00:00.000Z",
  updatedAt: "2026-12-20T09:00:00.000Z",
  endedAt: null,
  ...extra,
});

/** A run of the automation `a`, by the hour it started at. */
const ownRun = (
  runId: string,
  hour: number,
  status: WorkflowRun["status"],
  extra: Partial<WorkflowRun> = {},
) => {
  const startedAt = `2026-12-20T${String(hour).padStart(2, "0")}:00:00.000Z`;
  return codeRun(runId, status, { workflow: "automation:a", startedAt, ...extra });
};
const waitsOf = (
  runs: ReadonlyArray<WorkflowRun>,
  items: ReadonlyArray<AutomationInboxItem> = [],
) => ({
  inbox: items.map((item) => ({ environmentId: mac, item })),
  runs: new Map([[mac, heldAutomationRuns(runs)]]),
});
const asksStudy = { detail: "asks study" };
/** The run that came after, which the automation's summary tells. */
const NEWER: ReadonlyArray<[string, WorkflowRun]> = [
  ["queued", ownRun("b", 10, "waiting", { detail: "queue automation:a" })],
  ["at work", ownRun("b", 10, "running")],
  ["over", ownRun("b", 10, "completed", { endedAt: "2026-12-20T10:30:00.000Z" })],
];

describe.each(NEWER)("with a newer run %s", (_name, newer) => {
  const entry = on(mac, "a", { lastRun: newer });

  it.each<[string, WorkflowRun, ReadonlyArray<AutomationInboxItem>, "input" | "failed", object]>([
    [
      "asks in its thread",
      ownRun("a", 9, "waiting", asksStudy),
      [],
      "input",
      { by: "thread", runId: "a" },
    ],
    [
      "waits for an approval",
      ownRun("a", 9, "waiting", { detail: "ok" }),
      [approval(null)],
      "input",
      { by: "approval", runId: "r" },
    ],
    [
      "is blocked on a step",
      ownRun("r", 9, "paused"),
      [failedRun()],
      "failed",
      { by: "step", runId: "r", item: failedRun() },
    ],
    [
      "is blocked, and its owner put that away",
      ownRun("r", 9, "paused"),
      [failedRun("2026-12-20T09:30:00.000Z")],
      "failed",
      { by: "step", runId: "r", item: undefined },
    ],
  ])("calls for the owner while an older one %s", (_case, older, items, call, hold) => {
    const waits = waitsOf([newer, older], items);
    expect(automationHold(entry, waits)).toEqual(hold);
    expect(automationCall(entry, waits)).toBe(call);
    // Neither another automation nor another machine waits.
    expect(automationCall(on(mac, "b"), waits)).toBeNull();
    expect(automationCall(on(vps, "a"), waits)).toBeNull();
  });

  it.each<[string, WorkflowRun]>([
    ["works", ownRun("a", 9, "waiting", { detail: "agent study" })],
    ["tries again by itself", ownRun("a", 9, "paused", { resumesAt: "2026-12-20T11:00:00.000Z" })],
    ["is over", ownRun("a", 9, "completed")],
  ])("calls for nobody while an older one %s", (_case, older) => {
    expect(automationHold(entry, waitsOf([newer, older]))).toBeNull();
    expect(automationCall(entry, waitsOf([newer, older]))).toBeNull();
  });
});

it("gives the oldest run that waits, an answer before a failed step", () => {
  const entry = on(mac, "a", { lastRun: ownRun("d", 12, "waiting", asksStudy) });
  const blocked = [ownRun("c", 11, "paused"), ownRun("a", 8, "paused")];
  const asking = [ownRun("d", 12, "waiting", asksStudy), ownRun("b", 9, "waiting", asksStudy)];
  expect(automationHold(entry, waitsOf([...blocked, ...asking]))).toMatchObject({ runId: "b" });
  expect(automationHold(on(mac, "a"), waitsOf(blocked))).toMatchObject({ runId: "a" });
});

it("no longer waits once the live list says so, whatever the last list of automations says", () => {
  const entry = on(mac, "a", { lastRun: ownRun("a", 9, "waiting", asksStudy) });
  // Not read yet, the automations are all there is to go by.
  expect(automationHold(entry, { inbox: [], runs: new Map([[vps, []]]) })).toEqual({
    by: "thread",
    runId: "a",
  });
  const answered = ownRun("a", 9, "waiting", { detail: "agent study" });
  expect(automationHold(entry, waitsOf([answered]))).toBeNull();
  expect(automationCall(entry, waitsOf([answered]))).toBeNull();
});

it("knows whether two readings hold the same runs", () => {
  const run = ownRun("a", 9, "paused");
  const held = new Map([[mac, [run]]]);
  expect(isSameHeldRuns(held, new Map([[mac, [run]]]))).toBe(true);
  expect(isSameHeldRuns(held, new Map([[mac, [{ ...run }]]]))).toBe(false);
  expect(isSameHeldRuns(new Map(), new Map([[mac, []]]))).toBe(false);
});

it.each<[string, Partial<AutomationSummary>, string | null]>([
  ["its only bot", { steps: ["bot"], stepBots: [{ bot: "lea" }] }, "lea"],
  ["none of several", { steps: ["bot"], stepBots: [{ bot: "lea" }, { bot: "hugo" }] }, null],
  ["none with other steps", { steps: ["bot", "issue"], stepBots: [{ bot: "lea" }] }, null],
  ["none its server does not say", { steps: ["bot"] }, null],
])("names for a step that waits: %s", (_name, extra, botId) => {
  expect(botThatWaits(on(mac, "a", extra))).toEqual(
    botId === null ? null : { environmentId: mac, botId },
  );
});

it.each<[string, Partial<AutomationSummary>, boolean]>([
  ["it cannot start", { cannotStart: "publish" }, true],
  ["its state is gone", { problem: "missingState" }, true],
  ["its label is gone", { problem: "missingLabel" }, true],
  ["it is paused and could not start", { enabled: false, cannotStart: "publish" }, false],
  ["its account is not connected", { problem: "disconnected" }, false],
  ["all is well", {}, false],
])("says first what to change in it, or not: %s", (_name, extra, is) => {
  expect(needsChange(automation("a", extra))).toBe(is);
});

const child = { workflow: "other", parentRunId: "r", parentStep: "call" };
const again = { resumesAt: "2026-12-20T10:00:00.000Z", startedAt: "2026-12-20T09:30:00.000Z" };
const question = (runId: string): WorkflowQuestion => ({
  runId,
  name: "ship",
  request: { title: "Ship?" },
  askedAt: "2026-12-20T09:00:00.000Z",
  thread: null,
});

it.each<
  [
    string,
    ReadonlyArray<WorkflowRun>,
    ReadonlyArray<WorkflowQuestion>,
    ReadonlyArray<"input" | "failed">,
  ]
>([
  ["asks a question", [codeRun("r", "waiting")], [question("r")], ["input"]],
  [
    "its agent asks in its thread",
    [codeRun("r", "waiting", { detail: "asks review" })],
    [],
    ["input"],
  ],
  [
    "one it started asks in its thread",
    [codeRun("r", "waiting"), codeRun("c", "waiting", { ...child, detail: "asks review" })],
    [],
    ["input"],
  ],
  ["blocked on a step", [codeRun("r", "paused")], [], ["failed"]],
  [
    "one it started is blocked",
    [codeRun("r", "waiting"), codeRun("c", "paused", child)],
    [],
    ["failed"],
  ],
  ["tries again by itself", [codeRun("r", "paused", again)], [], []],
  [
    "blocked before one that tries again",
    [codeRun("n", "paused", again), codeRun("r", "paused")],
    [],
    ["failed"],
  ],
  [
    "one blocked, one that asks",
    [codeRun("n", "waiting"), codeRun("r", "paused")],
    [question("n")],
    ["input", "failed"],
  ],
  ["at work", [codeRun("r", "running")], [], []],
  ["its agent works", [codeRun("r", "waiting", { detail: "agent review" })], [], []],
  ["sleeps", [codeRun("r", "waiting", { detail: "sleep 1h" })], [], []],
])("says what a workflow written in code calls for: %s", (_name, runs, questions, calls) => {
  const workflows = ["w", "other"].map((name) => ({ name, version: 1, triggers: [] }));
  const listed = codeWorkflows({ workflows, runs, questions });
  const own = listed.find(({ workflow }) => workflow.name === "w")!;
  expect(callsOnce(codeWorkflowCalls(own))).toEqual(calls);
});

it("says that the file of a workflow has a problem", () => {
  const [broken] = codeWorkflows({
    workflows: [{ name: "w", version: 1, triggers: [], hasProblem: true }],
    runs: [],
    questions: [],
  });
  expect(codeWorkflowCalls(broken!)).toEqual(["failed"]);
  expect(callsOnce(["failed", null, "input", "failed"])).toEqual(["input", "failed"]);
});
