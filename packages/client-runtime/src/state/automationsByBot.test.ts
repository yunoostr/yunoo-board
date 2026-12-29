import {
  AutomationId,
  type AutomationSummary,
  BotId,
  type EnvironmentId,
  type WorkflowRun,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { codeWorkflows } from "../workflows.ts";
import {
  automationBots,
  automationCall,
  automationsByBot,
  callsOnce,
  codeWorkflowCall,
  filterAutomationsByBot,
  type KnownBots,
  nameUnderBot,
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

const run = (status: string) => ({
  status,
  startedAt: "2026-12-20T09:00:00.000Z",
  endedAt: null,
  detail: null,
});

it.each<[string, Partial<AutomationSummary>, boolean, "input" | "failed" | null]>([
  ["waits for an approval", { lastRun: run("stopped") }, true, "input"],
  ["waits while paused", { enabled: false }, true, "input"],
  ["stopped on an error", { lastRun: run("stopped") }, false, "failed"],
  ["left unfinished", { lastRun: run("unfinished") }, false, "failed"],
  ["cannot start", { cannotStart: "publish" }, false, "failed"],
  ["lost its account", { problem: "disconnected" }, false, "failed"],
  ["service silent for now", { problem: "unavailable" }, false, null],
  ["paused after an error", { enabled: false, lastRun: run("stopped") }, false, null],
  ["went well", { lastRun: run("completed") }, false, null],
])("calls for its owner or not: %s", (_name, extra, waits, call) => {
  expect(automationCall(automation("a", extra), waits)).toBe(call);
});

it("says what a workflow written in code calls for", () => {
  const codeRun = (workflow: string, status: WorkflowRun["status"]): WorkflowRun => ({
    runId: workflow,
    workflow,
    version: 1,
    title: workflow,
    status,
    detail: null,
    result: null,
    pauses: 0,
    retired: false,
    resumesAt: null,
    parentRunId: null,
    parentStep: null,
    startedAt: "2026-12-20T09:00:00.000Z",
    updatedAt: "2026-12-20T09:00:00.000Z",
    endedAt: null,
  });
  const listed = codeWorkflows({
    workflows: ["asks", "broken", "fine", "paused"].map((name) => ({
      name,
      version: 1,
      triggers: [],
      ...(name === "broken" ? { hasProblem: true } : {}),
    })),
    runs: [codeRun("asks", "waiting"), codeRun("paused", "paused")],
    questions: [
      {
        runId: "asks",
        name: "ship",
        request: { title: "Ship?" },
        askedAt: "2026-12-20T09:00:00.000Z",
        thread: null,
      },
    ],
  });
  const calls = listed.map(codeWorkflowCall);
  expect(calls).toEqual(["input", "failed", null, "failed"]);
  expect(callsOnce(calls.toReversed())).toEqual(["input", "failed"]);
});
