import type { EnvironmentAutomation } from "@yunoo/client-runtime/state/automations";
import { AutomationId, type AutomationSummary, type EnvironmentId } from "@yunoo/contracts";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import type { WaitingApproval } from "~/state/automations";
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

const store = vi.hoisted(() => ({
  entries: [] as Array<EnvironmentAutomation>,
  environments: [] as Array<EnvironmentId>,
  waiting: new Map<string, WaitingApproval>(),
}));

vi.mock(import("~/state/automations"), async (original) => ({
  ...(await original()),
  useAutomations: () => ({
    entries: store.entries,
    environments: store.environments,
    loaded: true,
    waiting: store.waiting,
  }),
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

import { AutomationsPage } from "./AutomationsPage";

/** The narrowest window the page is made for. */
async function narrowDesktop() {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1024, 768);
  return { [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height) };
}

const seed = () => {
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
  await expect.element(screen.getByText("Linear is disconnected")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Reconnect Linear" })).toBeVisible();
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

it("says how to turn them on while no machine has them", async () => {
  seed();
  store.environments = [];
  store.entries = [];
  await using screen = await render(<AutomationsPage search={{}} />);
  await expect
    .element(screen.getByText("Automations are off. Turn them on in Settings, under Labs."))
    .toBeVisible();
});
