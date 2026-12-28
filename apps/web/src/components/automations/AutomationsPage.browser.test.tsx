import type { EnvironmentAutomation } from "@yunoo/client-runtime/state/automations";
import type { EnvironmentProject } from "@yunoo/client-runtime/state/models";
import {
  type AutomationCreateInput,
  type AutomationGraph,
  AutomationId,
  type AutomationProjectServices,
  automationProblems,
  type AutomationProposalSummary,
  type AutomationSummary,
  type Bot,
  BotId,
  type EnvironmentId,
  ProjectId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import type { EnvironmentProposal, WaitingApproval } from "~/state/automations";
import { render } from "../../../test/render";

const mac = "mac" as EnvironmentId;
const vps = "vps" as EnvironmentId;

const automation = (
  id: string,
  name: string,
  extra: Partial<AutomationSummary> = {},
): AutomationSummary => ({
  id: AutomationId.make(id),
  name,
  enabled: true,
  publishedVersion: 1,
  createdAt: "2026-12-20T09:00:00.000Z",
  updatedAt: "2026-12-20T09:00:00.000Z",
  trigger: "time",
  steps: ["notify"],
  lastRun: null,
  nextRunAt: null,
  pausedAt: null,
  ...extra,
});

const hugo: Bot = {
  id: BotId.make("hugo"),
  name: "Hugo",
  role: "Team lead",
  picture: { kind: "yunoo", color: "#e9e4da", accessory: "beret" },
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-20T09:00:00.000Z",
  updatedAt: "2026-12-20T09:00:00.000Z",
};

const store = vi.hoisted(() => ({
  entries: [] as Array<EnvironmentAutomation>,
  environments: [] as Array<EnvironmentId>,
  stopped: [] as Array<EnvironmentId>,
  services: new Map<EnvironmentId, AutomationProjectServices>(),
  waiting: new Map<string, WaitingApproval>(),
  proposals: [] as Array<EnvironmentProposal>,
  projects: [] as ReadonlyArray<EnvironmentProject>,
  /** The machines whose bots can be asked for an automation, and those that have a bot. */
  askable: [] as Array<EnvironmentId>,
  withBot: [] as Array<EnvironmentId>,
}));

vi.mock(import("~/state/automations"), async (original) => ({
  ...(await original()),
  useAutomations: () => ({
    entries: store.entries,
    environments: store.environments,
    stopped: store.stopped,
    services: store.services,
    loading: [],
    loaded: true,
    waiting: store.waiting,
  }),
  useAutomationProposals: () => store.proposals,
  useAskableEnvironments: () => store.askable,
}));
vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useEnvironmentBots: () => ({
    entries: store.withBot.map((environmentId) => ({ environmentId, bot: hugo })),
    loaded: true,
    answered: store.environments,
  }),
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => store.projects,
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: vi.fn().mockImplementation(() => ({
    environments: [
      { environmentId: mac, label: "Mac", connection: { phase: "connected" } },
      { environmentId: vps, label: "VPS", connection: { phase: "connected" } },
    ],
  })),
}));

/** Whether Linear and GitHub answer, null before they were asked, and what Create was asked. */
const apps = vi.hoisted(() => ({
  connected: true as boolean | null,
  /** Whether GitHub's own tool is on the machine. */
  tool: "available" as "available" | "missing",
  created: [] as Array<AutomationCreateInput>,
}));

vi.mock(import("~/state/query"), async (original) => {
  const real = await original();
  const useEnvironmentQuery: typeof real.useEnvironmentQuery = (atom, resolve) => {
    const view = real.useEnvironmentQuery(atom, resolve);
    const label = String(atom?.label?.[0] ?? "");
    if (apps.connected === null) return { ...view, data: null, error: null };
    if (label.includes("issue-trackers:connections")) {
      const trackers = [
        { tracker: "linear", connected: true, account: apps.connected ? "me" : null },
      ];
      return { ...view, data: { trackers } as typeof view.data };
    }
    if (label.includes("source-control-discovery")) {
      const status = apps.connected ? "authenticated" : "unauthenticated";
      return {
        ...view,
        data: {
          versionControlSystems: [],
          sourceControlProviders: [{ kind: "github", status: apps.tool, auth: { status } }],
        } as typeof view.data,
      };
    }
    return view;
  };
  return { ...real, useEnvironmentQuery };
});

vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: () => async (call: { readonly input: AutomationCreateInput }) => {
    apps.created.push(call.input);
    // Not opened: what it would open is what is checked.
    return AsyncResult.failure(Cause.fail(new Error("not opened")));
  },
}));

import { AutomationsPage } from "./AutomationsPage";

/** The narrowest window the page is made for. */
async function narrowDesktop() {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1024, 768);
  return { [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height) };
}

const seed = () => {
  store.proposals = [];
  store.projects = [];
  store.askable = [];
  store.withBot = [];
  store.environments = [mac, vps];
  store.entries = [
    { environmentId: mac, automation: automation("a1", "Rapport du lundi") },
    {
      environmentId: vps,
      automation: automation("a2", "Surveiller la CI de nuit", {
        enabled: false,
        pausedAt: "2026-12-20T10:00:00.000Z",
      }),
    },
    {
      environmentId: vps,
      automation: automation("a3", "Doublons d'issues", { trigger: "issueOpened" }),
    },
  ];
  store.waiting = new Map([
    [
      "vps/a3",
      {
        itemId: "run-3:ok",
        question: "Fermer VEL-55 ?",
        createdAt: "2026-12-20T09:00:00.000Z",
        count: 2,
      },
    ],
  ]);
};

it("lists the automations of every machine in one list, each state in words", async () => {
  seed();
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByText("Your automations")).toBeVisible();
  await expect.element(screen.getByText("Rapport du lundi")).toBeVisible();
  await expect.element(screen.getByText("Surveiller la CI de nuit")).toBeVisible();
  await expect.element(screen.getByText("Mac", { exact: true })).toBeVisible();
  const list = screen.getByRole("list");
  await expect.element(list.getByText("Active", { exact: true })).toBeVisible();
  await expect.element(list.getByText("Paused", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Waits for your approval: Fermer VEL-55 ?")).toBeVisible();
  // Two approvals wait: it says so, and opens the oldest.
  await expect.element(screen.getByRole("button", { name: "Reply (2)" })).toBeVisible();
});

it("lists a scheduled task with its next time, its bot, and a clock", async () => {
  store.environments = [mac];
  store.entries = [
    {
      environmentId: mac,
      automation: automation("t1", "Rapport du lundi", {
        trigger: "scheduledTask",
        steps: ["bot", "notify"],
        nextRunAt: "2027-01-04T09:00:00",
      }),
    },
    {
      environmentId: mac,
      automation: automation("t2", "Ranger", { trigger: "scheduledTask", steps: ["prompt"] }),
    },
  ];
  store.waiting = new Map();
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByText(/^Next time .*January.* at 9/)).toBeVisible();
  await expect.element(screen.getByRole("img", { name: "Uses: A bot, Inbox" })).toBeVisible();
  await expect.element(screen.getByRole("img", { name: "Uses: A prompt" })).toBeVisible();
  const rows = screen.getByRole("list").filter({ hasText: "Ranger" }).element();
  expect(rows.querySelectorAll(".lucide-clock")).toHaveLength(2);
});

it("shows the active or the paused ones, those of one machine, or those a search finds", async () => {
  seed();
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{}} />);
  await userEvent.click(screen.getByRole("button", { name: "Paused" }));
  await expect.element(screen.getByText("Surveiller la CI de nuit")).toBeVisible();
  await expect.element(screen.getByText("Rapport du lundi")).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: "All" }));
  await userEvent.click(screen.getByRole("button", { name: "Filters" }));
  await userEvent.click(screen.getByRole("checkbox").first());
  await expect.element(screen.getByText("Rapport du lundi")).toBeVisible();
  await expect.element(screen.getByText("Doublons d'issues")).not.toBeInTheDocument();
});

it("finds the automation the inbox links to", async () => {
  seed();
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{ env: "vps", id: "a3" }} />);
  await expect.element(screen.getByText("Doublons d'issues")).toBeVisible();
  await expect.element(screen.getByText("Rapport du lundi")).not.toBeInTheDocument();
});

it("says in words why one cannot see what it watches", async () => {
  store.environments = [mac];
  store.entries = [
    {
      environmentId: mac,
      automation: automation("a4", "Tri", { trigger: "issueChanged", problem: "missingState" }),
    },
    {
      environmentId: mac,
      automation: automation("a5", "Relecture", {
        trigger: "issueOpened",
        problem: "disconnected",
        triggerService: "linear",
      }),
    },
    {
      environmentId: mac,
      automation: automation("a8", "Checklist", {
        trigger: "pullRequestOpened",
        problem: "missingTool",
        triggerService: "github",
      }),
    },
    {
      environmentId: mac,
      automation: automation("a6", "Envoi à la compta", {
        lastRun: {
          status: "stopped",
          startedAt: "2026-12-20T09:00:00.000Z",
          endedAt: "2026-12-20T09:01:00.000Z",
          detail: "Gmail asked to sign in again",
          runId: "run-6",
          failedStep: "Prévenir la compta",
        },
      }),
    },
    {
      environmentId: mac,
      automation: automation("a7", "Relance des devis", { publishedVersion: null }),
    },
  ];
  store.waiting = new Map();
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByText("The state it watches no longer exists")).toBeVisible();
  await expect.element(screen.getByText("Linear is not connected")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Reconnect Linear" })).toBeVisible();
  await expect.element(screen.getByText("The tool for GitHub is not installed")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "See how to install it" })).toBeVisible();
  // A stop names its step, never the service's own words, and offers to see the run.
  await expect
    .element(screen.getByText(/^Stopped .+: the step “Prévenir la compta” failed$/))
    .toBeVisible();
  await expect.element(screen.getByText(/Gmail asked/)).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "See" })).toBeVisible();
  // A draft says so once, on the right.
  await expect.element(screen.getByText("Draft", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("draft", { exact: true })).not.toBeInTheDocument();
});

it("says that a prompt was sent and its agent did not finish, before what still has to start", async () => {
  store.environments = [mac];
  const lastRun = {
    status: "unfinished",
    startedAt: "2026-12-20T09:00:00.000Z",
    endedAt: "2026-12-20T09:00:01.000Z",
    detail: "The provider's own words",
    runId: "run-1",
  };
  store.entries = [
    { environmentId: mac, automation: automation("a1", "Rapport", { heldStarts: 3, lastRun }) },
  ];
  store.waiting = new Map();
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect
    .element(screen.getByText(/^Prompt sent .+, but the agent did not finish$/))
    .toBeVisible();
  await expect
    .element(screen.getByText(/a step failed|own words|\d starts/))
    .not.toBeInTheDocument();
  // Its run has nothing wrong to show: the thread does, from the automation's page.
  await expect.element(screen.getByRole("button", { name: "See" })).not.toBeInTheDocument();
});

it("says that the last planned time was missed, whatever the run before it did", async () => {
  store.environments = [mac];
  const missed = (id: string, status: string) => ({
    environmentId: mac,
    automation: automation(id, `Rapport ${id}`, {
      missedWhileOff: true,
      lastRun: {
        status,
        startedAt: "2026-12-20T09:00:00.000Z",
        endedAt: "2026-12-20T09:00:01.000Z",
        detail: null,
        runId: `run-${id}`,
      },
    }),
  });
  store.entries = [missed("a1", "completed"), missed("a2", "unfinished")];
  store.waiting = new Map();
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{}} />);
  const line = screen.getByText("The last planned time was missed: Yunoo was off");
  await expect.element(line.first()).toBeVisible();
  expect(line.elements()).toHaveLength(2);
  await expect
    .element(screen.getByText(/a step failed|did not finish|: finished/))
    .not.toBeInTheDocument();
});

it("says what one that is on still has to start, unless its last run failed", async () => {
  using _clock = { [Symbol.dispose]: () => vi.useRealTimers() };
  vi.setSystemTime(new Date(2026, 11, 25, 22, 0));
  const heldStarts = 180;
  const run = {
    startedAt: "2026-12-25T09:00:00.000Z",
    endedAt: null,
    detail: null,
    runId: "run-1",
  };
  store.environments = [mac];
  store.entries = [
    automation("a1", "Tri", {
      heldStarts,
      releasing: { perHour: 20, lastAt: new Date(2026, 11, 26, 6, 0).toISOString() },
      lastRun: { ...run, status: "completed" },
    }),
    automation("a2", "Relecture", {
      heldStarts: 1,
      releasing: { perHour: 20, lastAt: new Date(2026, 11, 25, 22, 50).toISOString() },
    }),
    automation("a3", "Relance", { heldStarts: 40, releasing: { perHour: 20 } }),
    automation("a4", "Envoi", {
      heldStarts: 7,
      lastRun: { ...run, status: "stopped", failedStep: "Prévenir" },
    }),
  ].map((each) => ({ environmentId: mac, automation: each }));
  store.waiting = new Map();
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{}} />);
  for (const said of [
    "180 starts are waiting, all done tomorrow around 6 AM",
    "1 start is waiting, done around 11 PM",
    "40 starts are waiting.",
  ])
    await expect.element(screen.getByText(said, { exact: true })).toBeVisible();
  await expect.element(screen.getByText(/the step “Prévenir” failed$/)).toBeVisible();
  await expect.element(screen.getByText(/^7 starts/)).not.toBeInTheDocument();
});

it("says what fills one that takes no more run, before what it still has to start", async () => {
  store.environments = [mac];
  store.entries = [
    automation("a1", "Tri", { queueFull: { count: 20, by: "turn" }, heldStarts: 5 }),
    automation("a2", "Relecture", { queueFull: { count: 21, by: "blocked" } }),
    automation("a3", "Relance", { queueFull: { count: 20, by: "mixed" }, problem: "unavailable" }),
    // Why a newer server says it is full.
    automation("a4", "Envoi", { queueFull: { count: 30, by: "later" } }),
    automation("a5", "Suivi", { queueFull: { count: 20, by: "turn" }, problem: "disconnected" }),
  ].map((each) => ({ environmentId: mac, automation: each }));
  store.waiting = new Map();
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{}} />);
  for (const said of [
    "20 runs are waiting their turn, which is the most it keeps.",
    "21 runs are blocked by an error, which is the most it keeps.",
    "20 runs are waiting, which is the most it keeps.",
    "30 runs are waiting, which is the most it keeps.",
    "Cannot see what it watches: its account is not connected",
  ])
    await expect.element(screen.getByText(said, { exact: true })).toBeVisible();
  await expect.element(screen.getByText(/^5 starts/)).not.toBeInTheDocument();
});

it("says no end to the most starts it keeps, when more is read after them", async () => {
  using _clock = { [Symbol.dispose]: () => vi.useRealTimers() };
  vi.setSystemTime(new Date(2026, 11, 25, 14, 0));
  store.environments = [mac];
  const kept = {
    heldStarts: 200,
    heldFull: true,
    releasing: { perHour: 20, lastAt: new Date(2026, 11, 25, 17, 51).toISOString() },
  };
  store.entries = [
    automation("a1", "Tri", { ...kept, trigger: "issueOpened" }),
    automation("a2", "Relance", { ...kept, trigger: "webhook" }),
  ].map((each) => ({ environmentId: mac, automation: each }));
  store.waiting = new Map();
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{}} />);
  for (const said of [
    "200 starts are waiting, which is the most it keeps.",
    // A call that finds no room is not read again: these are the last.
    "200 starts are waiting, all done around 6 PM",
  ])
    await expect.element(screen.getByText(said, { exact: true })).toBeVisible();
});

it("says what it did before of one whose server predates what fills it", async () => {
  store.environments = [mac];
  const lastRun = {
    status: "waiting" as const,
    startedAt: "2026-12-20T09:00:00.000Z",
    endedAt: null,
    detail: null,
  };
  store.entries = [
    automation("a1", "Tri", { lastRun }),
    automation("a2", "Relance", { heldStarts: 200, releasing: { perHour: 20 }, lastRun }),
  ].map((each) => ({ environmentId: mac, automation: each }));
  store.waiting = new Map();
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByText(/^Running since/)).toBeVisible();
  await expect.element(screen.getByText("200 starts are waiting.", { exact: true })).toBeVisible();
  await expect.element(screen.getByText(/the most it keeps/)).not.toBeInTheDocument();
});

it("says a bot wrote the question it waits on", async () => {
  seed();
  store.waiting = new Map([
    [
      "vps/a3",
      {
        itemId: "run-3:ok",
        question: "Tout est vérifié",
        questionFrom: "bot",
        createdAt: "2026-12-20T09:00:00.000Z",
        count: 1,
      },
    ],
  ]);
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect
    .element(screen.getByText("Waits for your approval, in a bot's words: Tout est vérifié"))
    .toBeVisible();
});

it("says what cannot start, and on which machine all are stopped", async () => {
  using _none = { [Symbol.dispose]: () => void (store.stopped = []) };
  store.environments = [mac];
  store.stopped = [mac];
  store.entries = [
    automation("a1", "Tri", { cannotStart: "publish" }),
    automation("a2", "Relecture", { cannotStart: "change" }),
    automation("a3", "Relance", { cannotStart: "unreadable" }),
    automation("a4", "Envoi", {
      enabled: false,
      cannotStart: "publish",
      pausedAt: "2026-12-20T09:00:00.000Z",
    }),
  ].map((each) => ({ environmentId: mac, automation: each }));
  store.waiting = new Map();
  await using _viewport = await narrowDesktop();
  const stopped = "Automations are stopped for now. Yunoo tries again by itself.";
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByText(stopped)).toBeVisible();
  for (const said of [
    "Publish it again to put it back to work",
    "Change its steps, then publish it to put it back to work",
    "It can no longer be read",
  ])
    await expect.element(screen.getByText(said, { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Cannot start", { exact: true }).nth(2)).toBeVisible();
  await expect.element(screen.getByText(/^Paused since/)).toBeVisible();
  // The state never pushes the name out, however little room there is.
  await page.viewport(420, 900);
  await vi.waitFor(() =>
    expect(
      screen.getByText("Relecture", { exact: true }).element().getBoundingClientRect().width,
    ).toBeGreaterThan(50),
  );
});

it("names the machine whose automations are stopped when there are several", async () => {
  using _none = { [Symbol.dispose]: () => void (store.stopped = []) };
  seed();
  store.stopped = [mac];
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect
    .element(
      screen.getByText("Automations are stopped for now on Mac. Yunoo tries again by itself."),
    )
    .toBeVisible();
});

it("says how to turn them on while no machine has them", async () => {
  seed();
  store.environments = [];
  store.entries = [];
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect
    .element(screen.getByText("Automations are off. Turn them on in Settings, under Labs."))
    .toBeVisible();
});

const emptyWithApps = (connected: boolean | null) => {
  store.entries = [];
  store.environments = [mac];
  store.services = new Map([[mac, { p1: { issues: "linear", pullRequests: "github" } }]]);
  apps.connected = connected;
  apps.tool = "available";
  apps.created = [];
};

it("on an empty page, offers to build one or to start from eight templates", async () => {
  emptyWithApps(true);
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByText("Nothing runs yet")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Build it myself" })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Templates to try" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /Post a checklist/ })).toBeVisible();
  expect(
    screen.getByRole("button", { name: /^Create a bot|Create with a bot/ }).elements(),
  ).toEqual([]);
});

const TEMPLATES = [
  "Sort new issues",
  "Review each pull request",
  "Notify me of each new issue",
  "Post a checklist on each pull request",
  "Sort urgent issues",
  "Ask for my approval before finishing an issue",
  "File an issue for each pull request",
  "Monday morning reminder",
];

/** What the editor flags in a template, filled as a person would. */
const filled = (graph: AutomationGraph): AutomationGraph => ({
  ...graph,
  trigger:
    graph.trigger?.type === "issueChanged" ? { ...graph.trigger, to: "à terminer" } : graph.trigger,
  steps: graph.steps.map((step) =>
    step.type === "issue" && step.action === "setState"
      ? { ...step, state: "Done" }
      : step.type === "bot"
        ? { ...step, bot: "hugo" }
        : step,
  ),
});

it("opens each template as a draft on the one project, that runs once what it flags is filled", async () => {
  emptyWithApps(true);
  await using screen = await render(<AutomationsPage search={{}} />);
  for (const name of TEMPLATES) {
    await userEvent.click(screen.getByRole("button", { name: new RegExp(`^${name}`) }));
  }
  await vi.waitFor(() => expect(apps.created.map((each) => each.name)).toEqual(TEMPLATES));
  for (const created of apps.created) {
    const graph = created.graph!;
    if (graph.trigger !== null && "project" in graph.trigger) {
      expect(graph.trigger.project).toBe("p1");
    }
    expect(automationProblems(filled(graph), { publishing: true })).toEqual([]);
  }
});

it("says no app is missing before it knows", async () => {
  emptyWithApps(null);
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByRole("button", { name: /^Sort new issues/ })).toBeVisible();
  await expect.element(screen.getByText("Linear is not connected.")).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Connect" })).not.toBeInTheDocument();
});

it("says a template's app lacks its tool, rather than an account", async () => {
  emptyWithApps(false);
  apps.tool = "missing";
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect
    .element(screen.getByText("The tool for GitHub is not installed.").first())
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "See how to install it" }).first())
    .toBeVisible();
  await expect.element(screen.getByText("GitHub is not connected.")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Linear is not connected.").first()).toBeVisible();
});

it("says a template's app is not connected, and offers to connect it", async () => {
  emptyWithApps(false);
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByText("Linear is not connected.").first()).toBeVisible();
  await expect.element(screen.getByText("GitHub is not connected.").first()).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Connect" }).first()).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: /^Notify me of each new issue/ }))
    .not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: /^Monday morning reminder/ }))
    .toBeVisible();
});

const proposal = (
  id: string,
  name: string,
  extra: Partial<AutomationProposalSummary> = {},
): AutomationProposalSummary => ({
  id: AutomationId.make(id),
  isNew: true,
  name,
  botId: BotId.make("hugo"),
  threadId: null,
  message: null,
  stamp: "s1",
  isStale: false,
  createdAt: "2026-12-20T09:00:00.000Z",
  updatedAt: "2026-12-20T09:00:00.000Z",
  trigger: "time",
  triggerProject: null,
  steps: ["notify"],
  ...extra,
});

it("lists what bots prepared above the automations, and opens it to review", async () => {
  seed();
  store.proposals = [
    { environmentId: mac, proposal: proposal("p1", "Relance des devis") },
    { environmentId: vps, proposal: proposal("a3", "Doublons d'issues", { isNew: false }) },
  ];
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByText("To review")).toBeVisible();
  await expect.element(screen.getByText(/^New, prepared by A bot/)).toBeVisible();
  await expect.element(screen.getByText(/^A change proposed by A bot/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Review" }).first());
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/automations/mac/p1/proposal"),
  );
});

it("shows the service of a proposal whose project is named by its folder", async () => {
  seed();
  store.projects = [
    {
      id: ProjectId.make("p1"),
      environmentId: mac,
      title: "Atelier",
      workspaceRoot: "/work/p1",
      defaultModelSelection: null,
      scripts: [],
      createdAt: "2026-12-20T09:00:00.000Z",
      updatedAt: "2026-12-20T09:00:00.000Z",
    },
  ];
  store.services = new Map([[mac, { p1: { issues: "linear", pullRequests: null } }]]);
  store.proposals = ["p1", "/work/p1", "/work/other"].map((triggerProject, at) => ({
    environmentId: mac,
    proposal: proposal(`n${at}`, `Tri ${at}`, { trigger: "issueOpened", triggerProject }),
  }));
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByText("Tri 2")).toBeVisible();
  const [byId, byFolder, unknown] = screen
    .getByRole("button", { name: "Review" })
    .elements()
    .map((review) => review.closest("li")?.querySelector("svg")?.outerHTML);
  expect(byId).toBeDefined();
  expect(byFolder).toBe(byId);
  expect(unknown).not.toBe(byId);
});

it("says who prepared it and when in full on a phone", async () => {
  seed();
  const { innerWidth, innerHeight } = window;
  await page.viewport(390, 800);
  await using _size = {
    [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight),
  };
  store.proposals = [
    { environmentId: vps, proposal: proposal("a3", "Doublons d'issues", { isNew: false }) },
  ];
  await using screen = await render(<AutomationsPage search={{}} />);
  const line = screen.getByText(/^A change proposed by A bot/);
  await expect.element(line).toBeVisible();
  for (let at: Element | null = line.element(); at !== null; at = at.parentElement) {
    expect(at.scrollWidth, at.className).toBeLessThanOrEqual(at.clientWidth || at.scrollWidth);
  }
});

it("says a proposal is out of date, and leaves proposals out of the active ones", async () => {
  seed();
  store.proposals = [
    {
      environmentId: vps,
      proposal: proposal("a3", "Doublons d'issues", { isNew: false, isStale: true }),
    },
  ];
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByText(/has to make this change again/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Active" }));
  await expect.element(screen.getByText("To review")).not.toBeInTheDocument();
});

it("with nothing but a first proposal, does not say that nothing matches", async () => {
  seed();
  store.entries = [];
  store.proposals = [{ environmentId: mac, proposal: proposal("p1", "Relance des devis") }];
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByText("Relance des devis")).toBeVisible();
  await expect.element(screen.getByText("No automation matches.")).not.toBeInTheDocument();
});

it("offers to create with a bot first, and opens the request", async () => {
  seed();
  store.environments = [mac];
  store.askable = [mac];
  store.withBot = [mac];
  await using screen = await render(<AutomationsPage search={{}} />);
  await userEvent.click(screen.getByRole("button", { name: "Create", exact: true }));
  await expect.element(page.getByRole("menuitem").first()).toHaveTextContent("Create with a bot");
  await userEvent.click(page.getByRole("menuitem").first());
  await expect
    .element(page.getByRole("dialog").getByText("What you want to automate"))
    .toBeVisible();
});

it("offers a bot only on a machine that has one and can be asked", async () => {
  seed();
  store.askable = [mac];
  store.withBot = [vps];
  await using screen = await render(<AutomationsPage search={{}} />);
  await userEvent.click(screen.getByRole("button", { name: "Create", exact: true }));
  await expect.element(page.getByRole("menuitem").first()).toBeVisible();
  await expect.element(page.getByText(/with a bot/)).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");

  store.askable = [mac, vps];
  await screen.rerender(<AutomationsPage search={{ q: "" }} />);
  await userEvent.click(screen.getByRole("button", { name: "Create", exact: true }));
  await expect.element(page.getByText("Create with a bot on VPS")).toBeVisible();
  await expect.element(page.getByText("Create with a bot on Mac")).not.toBeInTheDocument();
});
