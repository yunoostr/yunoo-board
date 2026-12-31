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
  type WorkflowFilesReview,
  type WorkflowRun,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import type { EnvironmentAutomationItem } from "@yunoo/client-runtime/state/automationInbox";
import type { AutomationWaits, KnownBots } from "@yunoo/client-runtime/state/automations-by-bot";
import { type CodeWorkflow, codeWorkflows } from "@yunoo/client-runtime/workflows";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { useAutomationListStore } from "~/automationListStore";
import type { EnvironmentProposal, UnreadAutomations, WaitingApproval } from "~/state/automations";
import type { LinkedMachine } from "~/state/linkedMachines";
import type { EnvironmentCodeWorkflows } from "@yunoo/client-runtime/state/codeWorkflows";
import { NewDesignFrame } from "../../../test/newDesignFrame";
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
  off: [] as Array<EnvironmentId>,
  unread: [] as Array<UnreadAutomations>,
  services: new Map<EnvironmentId, AutomationProjectServices>(),
  waiting: new Map<string, WaitingApproval>(),
  proposals: [] as Array<EnvironmentProposal>,
  projects: [] as ReadonlyArray<EnvironmentProject>,
  /** The machines whose bots can be asked for an automation, and those that have a bot. */
  askable: [] as Array<EnvironmentId>,
  withBot: [] as Array<EnvironmentId>,
  /** The bots known here, and what the machines that run automations say of the linked ones. */
  bots: { entries: [], read: [] } as KnownBots,
  linked: new Map<string, LinkedMachine>(),
  /** What the inbox has of the automations. */
  inbox: [] as Array<EnvironmentAutomationItem>,
  /** The runs that wait for their owner. */
  runs: new Map() as AutomationWaits["runs"],
  /** The servers that do not answer. */
  disconnected: [] as Array<{ readonly environmentId: EnvironmentId; readonly label: string }>,
}));
vi.mock(import("~/state/automations"), async (original) => ({
  ...(await original()),
  useAutomations: () => ({
    entries: store.entries,
    environments: store.environments,
    stopped: store.stopped,
    off: store.off,
    services: store.services,
    loading: [],
    loaded: true,
    unread: store.unread,
    waiting: store.waiting,
  }),
  useAutomationWaits: () => ({ inbox: store.inbox, runs: store.runs }),
  useAutomationProposals: () => store.proposals,
  useAskableEnvironments: () => store.askable,
}));
/** The workflows written in code, and the machines where nobody allowed the files. */
const written = vi.hoisted(() => ({
  code: [] as Array<EnvironmentCodeWorkflows>,
  stopped: [] as Array<EnvironmentId>,
  toAllow: [] as Array<EnvironmentId>,
  review: null as Partial<WorkflowFilesReview> | null,
  cannotRead: false,
}));
vi.mock(import("~/state/codeWorkflows"), async (original) => ({
  ...(await original()),
  useCodeWorkflows: () => written.code,
  useStoppedWorkflowEnvironmentIds: () => written.stopped,
  useWorkflowFilesToAllow: () => written.toAllow,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScopeDenied: () => written.cannotRead,
}));
vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useEnvironmentBots: () => ({
    entries: store.withBot.map((environmentId) => ({ environmentId, bot: hugo })),
    loaded: true,
    answered: store.environments,
  }),
  useKnownBots: () => store.bots,
  useDisconnectedEnvironments: () => store.disconnected,
}));
vi.mock(import("~/state/linkedMachines"), async (original) => ({
  ...(await original()),
  useLinkedMachines: (_from: EnvironmentId, ids: ReadonlyArray<EnvironmentId>) =>
    new Map([...store.linked].filter(([id]) => ids.some((each) => each === id))),
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => store.projects,
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: () => mac,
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
  /** How many times the list was asked for again. */
  refreshed: 0,
}));

vi.mock(import("~/state/query"), async (original) => {
  const real = await original();
  const useEnvironmentQuery: typeof real.useEnvironmentQuery = (atom, resolve) => {
    const view = real.useEnvironmentQuery(atom, resolve);
    const label = String(atom?.label?.[0] ?? "");
    if (apps.connected === null) return { ...view, data: null, error: null };
    if (label.includes("automations:list")) {
      return { ...view, isPending: false, refresh: () => void apps.refreshed++ };
    }
    if (label.includes("workflows:review-files")) {
      return { ...view, data: written.review as typeof view.data, error: null };
    }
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

import { FrameList } from "../new-design/appFrameSlots";
import { AutomationsBar } from "../new-design/automations/AutomationsBar";
import { AutomationsHome } from "../new-design/automations/AutomationsHome";
import { useAutomationsView } from "../new-design/automations/automationsView";
import { AutomationsPage } from "./AutomationsPage";

/** The narrowest window the page is made for. */
async function narrowDesktop() {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1024, 768);
  return { [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height) };
}

const seed = () => {
  written.code = [];
  written.stopped = [];
  written.toAllow = [];
  store.inbox = [];
  store.runs = new Map();
  written.review = null;
  written.cannotRead = false;
  store.proposals = [];
  store.projects = [];
  store.askable = [];
  store.withBot = [];
  store.bots = { entries: [], read: [] };
  store.linked = new Map();
  useAutomationListStore.setState({ collapsed: [] });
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
  await expect.element(screen.getByRole("button", { name: "Reply (2)" })).toBeEnabled();
  // Not to who may only read.
  written.cannotRead = true;
  await screen.rerender(<AutomationsPage key="read-only" search={{}} />);
  await expect.element(screen.getByRole("button", { name: "Reply (2)" })).toBeDisabled();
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

it("says that no machine is connected", async () => {
  seed();
  store.environments = [];
  store.entries = [];
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByText("No machine is connected.")).toBeVisible();
});

const emptyWithApps = (connected: boolean | null) => {
  store.entries = [];
  store.environments = [mac];
  store.services = new Map([[mac, { p1: { issues: "linear", pullRequests: "github" } }]]);
  store.unread = [];
  apps.connected = connected;
  apps.refreshed = 0;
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

it("leaves the project of a template to choose when several fit, and saves none that is blank", async () => {
  emptyWithApps(true);
  const project = { issues: "linear", pullRequests: "github" };
  store.services = new Map([[mac, { p1: project, p2: project }]]);
  await using screen = await render(<AutomationsPage search={{}} />);
  for (const name of TEMPLATES) {
    await userEvent.click(screen.getByRole("button", { name: new RegExp(`^${name}`) }));
  }
  await vi.waitFor(() => expect(apps.created.map((each) => each.name)).toEqual(TEMPLATES));
  const graphs = apps.created.map((each) => each.graph!);
  expect(JSON.stringify(graphs)).not.toContain('"project"');
  // The editor asks for it: only the reminder is on no project.
  const asked = graphs.map((graph) =>
    automationProblems(filled(graph), { publishing: true }).some(
      ({ detail }) => detail === "project",
    ),
  );
  expect(asked).toEqual(TEMPLATES.map((name) => name !== "Monday morning reminder"));
});

it("says that a list could not be read, never that nothing runs, and reads it again", async () => {
  emptyWithApps(true);
  store.services = new Map();
  store.unread = [{ environmentId: mac, isListed: false }];
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByText("The automations could not be read.")).toBeVisible();
  await expect.element(screen.getByText("Nothing runs yet")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Templates to try")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(apps.refreshed).toBe(1);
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

const codeRun = (workflow: string, extra: Partial<WorkflowRun>): WorkflowRun => ({
  runId: `${workflow}-1`,
  workflow,
  version: 1,
  title: workflow,
  status: "completed",
  detail: null,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: "2026-12-20T09:00:00.000Z",
  updatedAt: "2026-12-20T09:00:00.000Z",
  endedAt: "2026-12-20T09:01:00.000Z",
  ...extra,
});
const onMac = (
  workflows: ReadonlyArray<CodeWorkflow>,
  extra: Partial<EnvironmentCodeWorkflows> = {},
): EnvironmentCodeWorkflows => ({
  environmentId: mac,
  workflows,
  state: "read",
  hasFileProblem: false,
  hasLatestRuns: true,
  hasFilesReview: true,
  ...extra,
});
const listed = (runs: ReadonlyArray<WorkflowRun>, names: ReadonlyArray<string>, broken?: string) =>
  codeWorkflows({
    workflows: names.map((name) => ({
      name,
      version: 1,
      triggers: [],
      file: `${name}.ts`,
      ...(name === broken ? { hasProblem: true } : {}),
    })),
    runs,
    questions: [
      {
        runId: "release-1",
        name: "ship",
        request: { title: "Ship 1.2?" },
        askedAt: "2026-12-20T09:00:00.000Z",
        thread: null,
      },
    ],
  });
/** A window this wide, until the test ends. */
const windowOf = async (width: number) => {
  const before = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(width, 800);
  return { [Symbol.asyncDispose]: () => page.viewport(before.width, before.height) };
};
const rowOf = (screen: Awaited<ReturnType<typeof render>>, name: string) =>
  screen.getByRole("listitem").filter({ has: page.getByRole("button", { name, exact: true }) });

it("lists the workflows written in code after the others, with how each goes", async () => {
  seed();
  written.code = [
    onMac(
      listed(
        [
          codeRun("deps", { result: "3 dependencies to update" }),
          codeRun("release", { status: "waiting", endedAt: null }),
          codeRun("broken", {}),
        ],
        ["deps", "release", "fresh", "broken"],
        "broken",
      ),
    ),
  ];
  await using screen = await render(<AutomationsPage search={{}} />, { router: "/automations" });
  const deps = rowOf(screen, "deps");
  await expect.element(deps.getByText("written in code · Mac")).toBeVisible();
  await expect.element(deps.getByText(/: 3 dependencies to update$/)).toBeVisible();
  await expect.element(deps.getByText("Active", { exact: true })).toBeVisible();
  await expect.element(rowOf(screen, "fresh").getByText("Has not run yet")).toBeVisible();
  await expect.element(rowOf(screen, "release").getByText(/: Asks: Ship 1\.2\?$/)).toBeVisible();
  await expect
    .element(
      rowOf(screen, "broken").getByText("Its file has a problem: its last change does not run"),
    )
    .toBeVisible();
  // Three automations and four workflows.
  await expect.element(screen.getByText("7", { exact: true })).toBeVisible();

  // In a narrow window the history would be over the question.
  await rowOf(screen, "release").getByRole("button", { name: "See", exact: true }).click();
  expect(screen.router?.state.location.search).not.toHaveProperty("history");
  await using _wide = await windowOf(1280);
  await rowOf(screen, "release").getByRole("button", { name: "See", exact: true }).click();
  expect(screen.router?.state.location.pathname).toBe("/automations/mac/code");
  expect(screen.router?.state.location.search).toMatchObject({
    workflow: "release",
    run: "release-1",
    history: true,
  });
  await rowOf(screen, "broken").getByRole("button", { name: "See", exact: true }).click();
  expect(screen.router?.state.location.search).toMatchObject({ file: "broken.ts" });

  // Nothing pauses one alone.
  await screen.getByRole("button", { name: "Paused" }).click();
  await expect.element(screen.getByText("Surveiller la CI de nuit")).toBeVisible();
  await expect.element(rowOf(screen, "deps")).not.toBeInTheDocument();
});

it("shows them where automations are off, and says nothing false of an older server", async () => {
  seed();
  store.entries = [];
  store.environments = [];
  written.code = [onMac(listed([], ["fresh"]), { hasLatestRuns: false, hasFileProblem: true })];
  await using screen = await render(<AutomationsPage search={{}} />, { router: "/automations" });
  await expect.element(rowOf(screen, "fresh").getByText("No recent run")).toBeVisible();
  await expect.element(screen.getByText(/Automations are off/)).not.toBeInTheDocument();
  await expect
    .element(screen.getByText("Something is wrong with the workflow files on Mac."))
    .toBeVisible();
  await screen.getByRole("button", { name: "See the files" }).click();
  expect(screen.router?.state.location.search).toMatchObject({ files: true });
});

it("says when the workflows of a machine could not be read", async () => {
  seed();
  written.code = [onMac([], { state: "unread" })];
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect
    .element(screen.getByText("The workflows written in code on Mac could not be read."))
    .toBeVisible();
});

const review = (extra: Partial<WorkflowFilesReview>): Partial<WorkflowFilesReview> => ({
  isAllowed: false,
  offBy: null,
  digest: "d",
  files: [],
  unfinishedRuns: 0,
  ...extra,
});
const aFile = { name: "a.ts", linksTo: null, source: "", isCut: false };

it("keeps one line for the files nobody allowed, with the way to read them", async () => {
  seed();
  written.stopped = [mac];
  written.review = review({ files: [aFile], unfinishedRuns: 2 });
  await using screen = await render(<AutomationsPage search={{}} />, { router: "/automations" });
  const line = rowOf(screen, "Workflow files");
  await expect
    .element(line.getByText("Stopped until you allow them, with 2 unfinished runs."))
    .toBeVisible();
  await line.getByRole("button", { name: "Review files" }).click();
  expect(screen.router?.state.location.pathname).toBe("/automations/mac/code");
  expect(screen.router?.state.location.search).toMatchObject({ files: true });
});

it.each([
  ["a file and no run", review({ files: [aFile] }), "Stopped until you allow them."],
  ["a run and no file", review({ unfinishedRuns: 1 }), /with 1 unfinished run\.$/],
  ["an unread count", review({ unfinishedRuns: null }), /Some of their runs may be unfinished/],
  ["an unread folder", review({ digest: null }), "Stopped until you allow them."],
])("says what is known of stopped files: %s", async (_name, known, text) => {
  seed();
  written.stopped = [mac];
  written.review = known;
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByText(text)).toBeVisible();
});

it("ends with the line of the files that run, and none while there is no file", async () => {
  seed();
  written.code = [onMac(listed([], ["fresh"]))];
  written.review = review({ isAllowed: true, files: [aFile, { ...aFile, name: "b.ts" }] });
  await using screen = await render(<AutomationsPage search={{}} />, { router: "/automations" });
  const line = rowOf(screen, "Workflow files");
  await expect.element(line.getByText("2 files, allowed to run.")).toBeVisible();
  const row = rowOf(screen, "fresh").element();
  expect(row.compareDocumentPosition(line.element())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  await line.getByRole("button", { name: "See the files" }).click();
  expect(screen.router?.state.location.search).toMatchObject({ files: true });

  written.review = review({ isAllowed: true });
  await screen.rerender(<AutomationsPage key="none" search={{}} />);
  await expect.element(rowOf(screen, "fresh")).toBeVisible();
  await expect.element(screen.getByText("Workflow files")).not.toBeInTheDocument();
});

it("has no line for stopped files when there is neither a file nor an unfinished run", async () => {
  seed();
  written.stopped = [mac];
  written.review = review({});
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByText("Rapport du lundi")).toBeVisible();
  await expect.element(screen.getByText("Workflow files")).not.toBeInTheDocument();
});

it("says why a limited connection cannot allow the files, with no button", async () => {
  seed();
  written.stopped = [mac];
  written.cannotRead = true;
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect
    .element(screen.getByText(/This connection cannot allow workflow files/))
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Review files" }))
    .not.toBeInTheDocument();
});

const lea: Bot = { ...hugo, id: BotId.make("lea"), name: "Léa" };
const zoe: Bot = { ...hugo, id: BotId.make("zoe"), name: "Zoé" };

/** Automations of three bots, one of them on the other machine, of a deleted one, and of none. */
const seedByBot = () => {
  seed();
  store.bots = {
    entries: [
      { environmentId: mac, bot: lea },
      { environmentId: mac, bot: hugo },
      { environmentId: vps, bot: zoe },
    ],
    read: [mac, vps],
  };
  const of = (id: string, name: string, extra: Partial<AutomationSummary>, on = mac) => ({
    environmentId: on,
    automation: automation(id, name, { steps: ["bot"], ...extra }),
  });
  store.entries = [
    of("b1", "Hugo : bilan du lundi", { stepBots: [{ bot: "hugo" }] }),
    of("b2", "Relire", {
      steps: ["bot", "issue"],
      stepServices: ["linear"],
      stepBots: [{ bot: "hugo" }, { bot: "lea" }, { bot: "zoe", environment: "vps" }],
    }),
    of("b3", "Léa : notes", {
      stepBots: [{ bot: "lea" }],
      lastRun: {
        // How the engine leaves a run whose step failed.
        status: "paused",
        startedAt: "2026-12-20T09:00:00.000Z",
        endedAt: null,
        detail: null,
        runId: "run-b3",
      },
    }),
    of("b4", "Zoé : stock", { stepBots: [{ bot: "zoe", environment: "vps" }] }),
    of("b5", "Zoé : prix", { stepBots: [{ bot: "zoe" }] }, vps),
    of("b6", "Veille", { stepBots: [{ bot: "gone" }] }),
    of("b7", "Sonnette", { steps: ["notify"], stepBots: [] }, vps),
  ];
  store.waiting = new Map();
};
const headings = (screen: Awaited<ReturnType<typeof render>>) =>
  screen
    .getByRole("heading", { level: 2 })
    .elements()
    .map((heading) => heading.querySelector(".font-semibold")?.textContent)
    .filter((name) => name !== undefined);

it("lists each automation once, under its first bot, whose name its title leaves out", async () => {
  seedByBot();
  written.code = [onMac(listed([], ["deps"]))];
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{}} />, { router: "/automations" });
  await expect.element(screen.getByRole("button", { name: /^Hugo 2 automations$/ })).toBeVisible();
  expect(headings(screen)).toEqual(["Léa", "Hugo", "Zoé", "Deleted bot", "No bot"]);

  // The whole name is read aloud, and shows on hover.
  const report = rowOf(screen, "Hugo : bilan du lundi");
  await expect.element(report.getByText("Bilan du lundi", { exact: true })).toBeVisible();
  await report.getByText("Bilan du lundi", { exact: true }).hover();
  await expect.element(page.getByText("Hugo : bilan du lundi", { exact: true })).toBeVisible();

  const review = rowOf(screen, "Relire");
  await expect.element(review.getByText(/^with/)).toHaveTextContent("with Léa+1Zoé");
  await expect.element(review.getByText("+1", { exact: true })).toBeVisible();
  await expect.element(review.getByRole("img", { name: "Uses: Linear" })).toBeVisible();

  // The machine is said once, by the bot; a row says the one that runs it when it is another.
  await expect
    .element(screen.getByRole("button", { name: /^Zoé VPS 2 automations$/ }))
    .toBeVisible();
  await expect.element(rowOf(screen, "Zoé : stock").getByText("runs on Mac")).toBeVisible();
  await expect.element(rowOf(screen, "Zoé : prix").getByText(/VPS/)).not.toBeInTheDocument();
  await expect.element(rowOf(screen, "Sonnette").getByText("VPS")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: /^No bot 2 automations$/ }))
    .toBeVisible();
  await expect.element(rowOf(screen, "deps")).toBeVisible();

  // The name has a hover of its own, and still opens the row.
  await report.getByText("Bilan du lundi", { exact: true }).click();
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/automations/mac/b1"),
  );
});

const inboxItem = {
  id: "i",
  automationId: AutomationId.make("b3"),
  automationName: "Léa : notes",
  runId: "run-b3",
  step: "s1",
  createdAt: "2026-12-20T09:00:00.000Z",
  doneAt: null,
};

it("folds a section with the keyboard, says what waits behind it, and stays folded", async () => {
  seedByBot();
  store.inbox = [
    {
      environmentId: mac,
      item: {
        ...inboxItem,
        kind: "approval",
        question: "Envoyer ?",
        approveLabel: "Oui",
        refuseLabel: "Non",
        deadline: null,
        outcome: null,
      },
    },
  ];
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{}} />);
  const heading = screen.getByRole("button", { name: /^Léa 1/ });
  await expect.element(heading).toHaveAttribute("aria-expanded", "true");
  await expect.element(heading).not.toHaveAccessibleName(/Waiting for your answer/);
  (heading.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(heading).toHaveAttribute("aria-expanded", "false");
  await expect.element(rowOf(screen, "Léa : notes")).not.toBeInTheDocument();
  await expect.element(heading).toHaveAccessibleName("Léa 1 automation Waiting for your answer");
  store.inbox = [
    {
      environmentId: mac,
      item: {
        ...inboxItem,
        kind: "runFailed",
        stepTitle: "Envoyer",
        tries: 3,
        failure: { code: "failed" },
      },
    },
  ];
  await screen.rerender(<AutomationsPage key="failed" search={{}} />);
  await expect.element(heading).toHaveAccessibleName("Léa 1 automation Failed");
  // Its run tries again by itself: nobody has anything to do.
  store.inbox = [];
  await screen.rerender(<AutomationsPage key="again" search={{}} />);
  await expect.element(heading).toHaveAccessibleName("Léa 1 automation");
  await expect.element(rowOf(screen, "Relire")).toBeVisible();
  expect(window.localStorage.getItem("yunoo:automation-list:v1")).toContain("lea");
});

it("says on the row that a failed step holds the run, in the words of its page", async () => {
  seedByBot();
  const failed = (id: string, extra: object = {}) => ({
    environmentId: mac,
    item: {
      ...inboxItem,
      automationId: AutomationId.make(id),
      runId: `run-${id}`,
      kind: "runFailed" as const,
      stepTitle: "",
      tries: 3,
      failure: { code: "failed" },
      ...extra,
    },
  });
  const paused = store.entries[2]!.automation.lastRun!;
  const lastRun = (id: string, status = "paused") => ({ ...paused, status, runId: `run-${id}` });
  store.entries = [
    ...store.entries.filter(({ automation: { id } }) => id === "b3"),
    ...[
      automation("r1", "Relire", {
        steps: ["bot", "issue"],
        stepBots: [{ bot: "lea" }],
        lastRun: lastRun("r1"),
      }),
      automation("r2", "Trier", { stepBots: [{ bot: "lea" }], lastRun: lastRun("r2") }),
      automation("r3", "Ranger", { stepBots: [{ bot: "lea" }], lastRun: lastRun("r3") }),
      automation("r4", "Envoyer", {
        stepBots: [{ bot: "lea" }],
        lastRun: lastRun("r4", "running"),
      }),
      automation("r5", "Classer", {
        stepBots: [{ bot: "lea" }],
        lastRun: lastRun("r5", "running"),
      }),
    ].map((each) => ({ environmentId: mac, automation: each })),
  ];
  store.inbox = [
    failed("b3"),
    failed("r1"),
    failed("r2", { onTrigger: true, about: { name: "YB-1", url: "https://linear.app/x/YB-1" } }),
    failed("r5", { runId: "run-before" }),
  ];
  await using screen = await render(<AutomationsPage search={{}} />, { router: "/automations" });
  await expect
    .element(rowOf(screen, "Léa : notes").getByText("Léa could not finish"))
    .toBeVisible();
  await expect.element(rowOf(screen, "Relire").getByText("A step could not finish")).toBeVisible();
  await expect
    .element(rowOf(screen, "Trier").getByText("The description of YB-1 could not be read."))
    .toBeVisible();
  // One that tries again by itself, and one at work, go on.
  for (const name of ["Ranger", "Envoyer"]) {
    await expect.element(rowOf(screen, name).getByText(/^Running since/)).toBeVisible();
    await expect.element(rowOf(screen, name).getByText("Active")).toBeVisible();
  }
  // One at work after another that is blocked: the row tells the one that waits.
  await expect.element(rowOf(screen, "Classer").getByText("A step could not finish")).toBeVisible();
  await rowOf(screen, "Classer").getByRole("button", { name: "See", exact: true }).click();
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/automations/mac/r5/runs/run-before"),
  );
});

it("says on the heading and on the row that an agent asks in its thread", async () => {
  seedByBot();
  const paused = store.entries[2]!.automation.lastRun!;
  const waiting = (id: string, detail: string, extra: object = {}) => ({
    environmentId: mac,
    automation: automation(id, `Task ${id}`, {
      steps: ["bot"],
      stepBots: [{ bot: "lea" }],
      lastRun: { ...paused, status: "waiting", detail, runId: `run-${id}` },
      ...extra,
    }),
  });
  store.entries = [
    waiting("q1", "asks review"),
    waiting("q2", "asks review", { steps: ["bot", "issue"] }),
    waiting("q3", "asks review", { enabled: false }),
    waiting("q4", "agent review"),
  ];
  useAutomationListStore.setState({ collapsed: ["bot\nmac\nlea"] });
  await using screen = await render(<AutomationsPage search={{}} />, { router: "/automations" });
  const heading = screen.getByRole("button", { name: /^Léa 4/ });
  await expect.element(heading).toHaveAccessibleName(/Waiting for your answer/);
  await heading.click();
  await expect
    .element(rowOf(screen, "Task q1").getByText("Léa is waiting for your answer"))
    .toBeVisible();
  await expect
    .element(rowOf(screen, "Task q2").getByText("Waiting for your answer", { exact: true }))
    .toBeVisible();
  // As the heading, also once it is paused: its agent still waits.
  await expect
    .element(rowOf(screen, "Task q3").getByText("Léa is waiting for your answer"))
    .toBeVisible();
  await expect.element(rowOf(screen, "Task q4").getByText(/^Running since/)).toBeVisible();
  await rowOf(screen, "Task q1").getByRole("button", { name: "See", exact: true }).click();
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/automations/mac/q1/runs/run-q1"),
  );
});

const newerRun = {
  startedAt: "2026-12-20T10:00:00.000Z",
  endedAt: null,
  runId: "run-newer",
};
const queued = { ...newerRun, status: "waiting", detail: "queue automation:w" };
const working = { ...newerRun, status: "running", detail: null };
const over = { ...newerRun, status: "completed", detail: null, endedAt: newerRun.startedAt };
const heldRun = (runId: string, status: "waiting" | "paused", detail: string | null) =>
  new Map([[mac, [codeRun("automation:w", { runId, status, detail, resumesAt: null })]]]);

it.each([
  ["asks", "queued", queued, "Waiting for your answer", "Léa is waiting for your answer"],
  ["asks", "at work", working, "Waiting for your answer", "Léa is waiting for your answer"],
  ["asks", "over", over, "Waiting for your answer", "Léa is waiting for your answer"],
  ["is blocked", "queued", queued, "Failed", "Léa could not finish"],
  ["is blocked", "at work", working, "Failed", "Léa could not finish"],
  ["is blocked", "over", over, "Failed", "Léa could not finish"],
  ["needs a yes", "queued", queued, "Waiting for your answer", "Waits for your approval: Ship?"],
  ["needs a yes", "at work", working, "Waiting for your answer", "Waits for your approval: Ship?"],
  ["needs a yes", "over", over, "Waiting for your answer", "Waits for your approval: Ship?"],
])(
  "tells of an older run that %s while the newest is %s",
  async (what, _newest, lastRun, said, line) => {
    seedByBot();
    store.entries = [
      {
        environmentId: mac,
        automation: automation("w", "Task", {
          steps: ["bot"],
          stepBots: [{ bot: "lea" }],
          lastRun,
        }),
      },
    ];
    if (what === "needs a yes") {
      const { createdAt } = inboxItem;
      const asked = { question: "Ship?", approveLabel: "Yes", refuseLabel: "No", deadline: null };
      const automationId = AutomationId.make("w");
      const item = { ...inboxItem, ...asked, automationId, kind: "approval" as const };
      store.inbox = [{ environmentId: mac, item: { ...item, outcome: null } }];
      store.waiting = new Map([["mac/w", { itemId: "i", question: "Ship?", createdAt, count: 1 }]]);
    } else {
      store.runs =
        what === "asks"
          ? heldRun("run-older", "waiting", "asks study")
          : heldRun("run-older", "paused", null);
    }
    useAutomationListStore.setState({ collapsed: ["bot\nmac\nlea"] });
    await using screen = await render(<AutomationsPage search={{}} />, { router: "/automations" });
    const heading = screen.getByRole("button", { name: /^Léa 1/ });
    await expect.element(heading).toHaveAccessibleName(`Léa 1 automation ${said}`);
    await heading.click();
    await expect.element(rowOf(screen, "Task").getByText(line)).toBeVisible();
    if (what === "needs a yes") {
      await expect
        .element(rowOf(screen, "Task").getByRole("button", { name: "Reply" }))
        .toBeVisible();
      return;
    }
    await rowOf(screen, "Task").getByRole("button", { name: "See", exact: true }).click();
    await vi.waitFor(() =>
      expect(screen.router?.state.location.pathname).toBe("/automations/mac/w/runs/run-older"),
    );
  },
);

it("keeps what mends an automation while a run of it waits", async () => {
  seedByBot();
  const task = (id: string, name: string, extra: Partial<AutomationSummary>) => ({
    environmentId: mac,
    automation: automation(id, name, {
      steps: ["bot"],
      stepBots: [{ bot: "lea" }],
      lastRun: queued,
      ...extra,
    }),
  });
  store.entries = [
    task("w", "Cut off", { problem: "disconnected" }),
    task("w", "Broken", { cannotStart: "publish" }),
    task("w", "Lost", { problem: "missingState" }),
    task("x", "Quiet", {}),
  ];
  store.runs = heldRun("run-older", "waiting", "asks study");
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect
    .element(rowOf(screen, "Cut off").getByText("Léa is waiting for your answer"))
    .toBeVisible();
  await expect
    .element(rowOf(screen, "Cut off").getByRole("button", { name: "Reconnect" }))
    .toBeVisible();
  await expect.element(rowOf(screen, "Broken").getByText("Cannot start")).toBeVisible();
  // Only the line says what to do.
  await expect
    .element(rowOf(screen, "Broken").getByText("Publish it again to put it back to work"))
    .toBeVisible();
  await expect
    .element(rowOf(screen, "Lost").getByText("The state it watches no longer exists"))
    .toBeVisible();
  await expect
    .element(rowOf(screen, "Lost").getByRole("button", { name: "See", exact: true }))
    .toBeVisible();
  // No run of this one waits.
  await expect.element(rowOf(screen, "Quiet").getByText(/^Running since/)).toBeVisible();
});

it("says on a folded heading that workflow files wait to be allowed", async () => {
  seedByBot();
  useAutomationListStore.setState({ collapsed: ["none"] });
  written.stopped = [vps];
  await using screen = await render(<AutomationsPage search={{}} />);
  const heading = screen.getByRole("button", { name: /^No bot/ });
  await expect.element(heading).toHaveAccessibleName("No bot 1 automation");
  written.toAllow = [vps];
  await screen.rerender(<AutomationsPage key="files" search={{}} />);
  await expect.element(heading).toHaveAccessibleName("No bot 1 automation Waiting for your answer");
});

it("opens a folded section while a search finds something in it, by the whole name", async () => {
  seedByBot();
  useAutomationListStore.setState({ collapsed: ["bot\nmac\nlea", "bot\nmac\nhugo"] });
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{ q: "léa :" }} />);
  await expect.element(rowOf(screen, "Léa : notes")).toBeVisible();
  expect(headings(screen)).toEqual(["Léa"]);
  await expect.element(screen.getByRole("button", { name: /^Léa 1/ })).not.toBeInTheDocument();
  await screen.rerender(<AutomationsPage search={{}} />);
  await expect
    .element(screen.getByRole("button", { name: /^Léa 1/ }))
    .toHaveAttribute("aria-expanded", "false");
  // The inbox links to one: it shows too.
  await screen.rerender(<AutomationsPage search={{ env: "mac", id: "b1" }} />);
  await expect.element(rowOf(screen, "Hugo : bilan du lundi")).toBeVisible();
});

it("keeps the name of a bot whose machine is off, and says so", async () => {
  seedByBot();
  store.linked = new Map([
    ["vps", { name: "Tour", isOff: true, isUnlinked: false, bots: null }],
    ["else", { name: "Grenier", isOff: false, isUnlinked: true, bots: null }],
  ]);
  store.entries = [
    ...store.entries,
    {
      environmentId: mac,
      automation: automation("b8", "Ailleurs", {
        stepBots: [{ bot: "max", environment: "else" }],
      }),
    },
  ];
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByRole("button", { name: /^Zoé VPS is off 2/ })).toBeVisible();
  // Of a bot this app does not know, only its machine is said.
  await expect
    .element(screen.getByRole("button", { name: /^A bot Grenier is not linked 1/ }))
    .toBeVisible();
});

it("keeps apart what an older server does not say the bot of", async () => {
  seedByBot();
  store.entries = [
    ...store.entries,
    { environmentId: vps, automation: automation("o1", "Ancienne", { steps: ["bot"] }) },
  ];
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect.element(screen.getByRole("heading", { name: "Other automations" })).toBeVisible();
  const old = rowOf(screen, "Ancienne");
  await expect.element(old.getByText("VPS", { exact: true })).toBeVisible();
  await expect.element(old.getByRole("img", { name: "Uses: A bot" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /^No bot 1 automation$/ })).toBeVisible();
});

it("keeps the bot's name in view while its automations scroll, clear of the focused row", async () => {
  seedByBot();
  store.entries = Array.from({ length: 30 }, (_, at) => ({
    environmentId: mac,
    automation: automation(`s${at}`, `Tâche ${at}`, { stepBots: [{ bot: "hugo" }] }),
  }));
  await using _viewport = await narrowDesktop();
  await using screen = await render(<AutomationsPage search={{}} />);
  const heading = screen.getByRole("heading", { name: /^Hugo/ });
  await expect.element(heading).toBeVisible();
  const scroller = heading.element().closest(".overflow-y-auto")!;
  scroller.scrollTop = 1200;
  const stuck = () => heading.element().getBoundingClientRect();
  await vi.waitFor(() =>
    expect(Math.round(stuck().top - scroller.getBoundingClientRect().top)).toBe(24),
  );
  const row = screen.getByRole("button", { name: "Tâche 5", exact: true }).element();
  (row as HTMLElement).focus();
  await vi.waitFor(() =>
    expect(row.getBoundingClientRect().top).toBeGreaterThanOrEqual(stuck().bottom),
  );
});

describe("in the new design", () => {
  const bar = () => (
    <NewDesignFrame>
      <FrameList title="Automations">
        <AutomationsBar />
      </FrameList>
    </NewDesignFrame>
  );
  const seedBar = () => {
    seed();
    store.unread = [];
    useAutomationsView.setState({ show: "all", query: null, machines: [], last: null });
  };

  it("lists what waits for its owner, what is on and what is paused, and searches them", async () => {
    seedBar();
    store.proposals = [
      {
        environmentId: mac,
        proposal: proposal("p1", "Rappel des stages"),
      },
    ];
    await using _viewport = await narrowDesktop();
    await using screen = await render(bar());
    const list = screen.getByRole("navigation", { name: "The page's list" });
    await expect.element(list.getByRole("heading", { name: "To approve" })).toBeVisible();
    await expect
      .element(list.getByRole("link", { name: /^Rappel des stages/ }))
      .toHaveAttribute("href", "/automations/mac/p1/proposal");
    await expect.element(list.getByRole("heading", { name: "Paused" })).toBeVisible();
    await userEvent.click(screen.getByRole("tab", { name: "Paused 1" }));
    await expect.element(list.getByRole("link")).toHaveAccessibleName(/^Surveiller la CI de nuit/);
    await userEvent.click(screen.getByRole("tab", { name: "All" }));
    await userEvent.click(screen.getByRole("button", { name: "Search an automation" }));
    await userEvent.keyboard("rapport");
    await expect.element(list.getByRole("link")).toHaveAccessibleName(/^Rapport du lundi/);
    await userEvent.keyboard("{Escape}");
    await expect.element(list.getByRole("link", { name: /^Doublons/ })).toBeVisible();
  });

  // regression: the list said that nothing runs, and counted none, while no server answered
  it("says which server is disconnected, not that nothing runs, when none answers", async () => {
    using _none = { [Symbol.dispose]: () => void (store.disconnected = []) };
    seedBar();
    store.entries = [];
    store.environments = [];
    store.proposals = [];
    store.disconnected = [{ environmentId: mac, label: "Mac" }];
    await using _viewport = await narrowDesktop();
    await using screen = await render(bar());
    await expect.element(screen.getByText("Mac is disconnected.")).toBeVisible();
    await expect.element(screen.getByText("Nothing runs yet")).not.toBeInTheDocument();
    await expect.element(screen.getByRole("tab", { name: "Active", exact: true })).toBeVisible();
    await expect.element(screen.getByRole("tab", { name: "Paused", exact: true })).toBeVisible();
  });

  it("names one that can no longer be read, among the others", async () => {
    seedBar();
    store.entries = [
      ...store.entries,
      {
        environmentId: mac,
        automation: automation("a9", "Vieille", { cannotStart: "unreadable" }),
      },
    ];
    store.unread = [{ environmentId: vps, isListed: true }];
    await using _viewport = await narrowDesktop();
    await using screen = await render(bar());
    await expect
      .element(screen.getByRole("link", { name: /^Vieille.*It can no longer be read/ }))
      .toBeVisible();
    await expect.element(screen.getByRole("link", { name: /^Rapport du lundi/ })).toBeVisible();
    await expect.element(screen.getByText(/automations on VPS could not be read/)).toBeVisible();
    store.unread = [];
  });

  it("opens on the first one that is on, and says first that all were paused", async () => {
    seedBar();
    await using _viewport = await narrowDesktop();
    const home = (
      <NewDesignFrame>
        <AutomationsHome search={{}} />
      </NewDesignFrame>
    );
    {
      await using screen = await render(home);
      await vi.waitFor(() =>
        expect(screen.router?.state.location.pathname).toBe("/automations/mac/a1"),
      );
    }
    store.entries = store.entries.map(({ automation: each, environmentId }) => ({
      environmentId,
      automation: { ...each, enabled: false, pausedTogether: true },
    }));
    await using screen = await render(home);
    await expect.element(screen.getByText(/paused with “Pause all” on Mac/)).toBeVisible();
    expect(screen.router?.state.location.pathname).toBe("/");
  });
});
