import { RegistryContext } from "@effect/atom-react";
import {
  AutomationId,
  type AutomationSummary,
  type Bot,
  BotId,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  type ScheduledTask,
  ScheduledTaskId,
  ThreadId,
} from "@yunoo/contracts";
import { type Atom, AtomRegistry } from "effect/reactivity";
import type { ReactNode } from "react";
import { userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render as renderUi, type Screen } from "../../../test/render";

const environmentId = EnvironmentId.make("mac");
const threadId = ThreadId.make("thread");
const at = "2026-12-20T09:00:00.000Z";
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
  createdAt: at,
  updatedAt: at,
};
const task = (id: string, extra: Partial<ScheduledTask> = {}): ScheduledTask => ({
  id: ScheduledTaskId.make(id),
  title: `Task ${id}`,
  prompt: "Write the report",
  enabled: true,
  schedule: { type: "interval", everyMs: 3_600_000 },
  projectId: ProjectId.make("project"),
  threadId,
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
  createdBy: "user",
  creationSource: "web",
  createdAt: at,
  updatedAt: at,
  nextRunAt: null,
  lastRunAt: null,
  lastRunStatus: "never",
  lastRunError: null,
  runCount: 0,
  ...extra,
});
const automation = (id: string, extra: Partial<AutomationSummary> = {}): AutomationSummary => ({
  id: AutomationId.make(id),
  name: `Automation ${id}`,
  enabled: true,
  publishedVersion: 1,
  createdAt: at,
  updatedAt: at,
  trigger: "scheduledTask",
  steps: ["bot"],
  bots: [],
  lastRun: null,
  nextRunAt: null,
  pausedAt: null,
  ...extra,
});

/** One server, with automations on or off in Labs, and what it lists. */
const server = vi.hoisted(() => ({
  isLabsOn: true,
  tasks: [] as ReadonlyArray<ScheduledTask>,
  automations: [] as ReadonlyArray<AutomationSummary>,
  /** Whether the automations were asked for. */
  isAsked: false,
  machines: ["mac"] as ReadonlyArray<string>,
  /** The machines whose automations are not read yet. */
  slow: [] as ReadonlyArray<string>,
}));
vi.mock(import("~/state/presentation"), async (original) => {
  const actual = await original();
  const { Atom: atoms } = await import("effect/reactivity");
  return {
    ...actual,
    environmentPresentations: {
      ...actual.environmentPresentations,
      serverConfigsAtom: atoms
        .make(
          () =>
            new Map(
              server.machines.map((id) => [
                id,
                { settings: { automationsEnabled: server.isLabsOn } },
              ]),
            ),
        )
        .pipe(atoms.setIdleTTL(0)) as never,
    },
    environmentSummaries: {
      ...actual.environmentSummaries,
      connectedEnvironmentIdsAtom: atoms
        .make(() => server.machines as ReadonlyArray<EnvironmentId>)
        .pipe(atoms.setIdleTTL(0)),
    },
  };
});
vi.mock(import("~/state/query"), async (original) => {
  const { Atom: atoms } = await import("effect/reactivity");
  const labelOf = (atom: Atom.Atom<unknown> | null) => String(atom?.label?.[0] ?? "");
  return {
    ...(await original()),
    useEnvironmentQuery: ((atom: Atom.Atom<unknown> | null) => ({
      data: labelOf(atom).includes("scheduled") ? { tasks: server.tasks } : null,
      error: null,
      isPending: false,
      refresh: () => {},
    })) as never,
    environmentQueryDataAtom: ((atom: Atom.Atom<unknown>) =>
      atoms.make(() => {
        if (!labelOf(atom).includes("automations:list")) return null;
        server.isAsked = true;
        if (server.slow.some((id) => labelOf(atom).includes(id))) return null;
        return { automations: server.automations };
      })) as never,
  };
});
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: (() => ({
    environmentId,
    label: "Mac",
    connection: { phase: "connected" },
    serverConfig: {},
  })) as never,
  useDisconnectedEnvironments: () => [],
}));
vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useEnvironmentBots: () => ({
    entries: [{ environmentId, bot: hugo }],
    loaded: true,
    answered: [environmentId],
  }),
}));

import { BotProfilePage } from "../bots/BotProfilePage";
import { ThreadAutomationsPanel } from "../chat/ThreadAutomationsPanel";
import { ScheduledTaskRow } from "../settings/ScheduledTasksSettings";
import { SidebarProvider } from "../ui/sidebar";

const setup = (given: Partial<typeof server>) =>
  Object.assign(
    server,
    { isLabsOn: true, tasks: [], automations: [], isAsked: false, machines: ["mac"], slow: [] },
    given,
  );
/** With nothing kept of what an earlier server said. */
const fresh = (ui: ReactNode) => (
  <RegistryContext value={AtomRegistry.make()}>{ui}</RegistryContext>
);
const render = (ui: ReactNode) => renderUi(fresh(ui));
const locationOf = (screen: Screen) => screen.router?.state.location;

const settingsRow = (shown: ScheduledTask) => (
  <ScheduledTaskRow
    environmentId={environmentId}
    task={shown}
    timeZone={undefined}
    onEdit={() => {}}
  />
);
const panel = <ThreadAutomationsPanel environmentId={environmentId} threadId={threadId} />;
const botPage = (botId: string) => (
  <SidebarProvider>
    <BotProfilePage environmentId={environmentId} botId={botId} tab="automations" />
  </SidebarProvider>
);

it("leads from a scheduled task to its automation, in the settings and in a thread", async () => {
  setup({
    tasks: [task("one")],
    automations: [automation("other"), automation("a1", { task: ScheduledTaskId.make("one") })],
  });
  await using settings = await render(settingsRow(task("one")));
  await userEvent.click(settings.getByRole("link", { name: "Open in Automations" }));
  expect(locationOf(settings)?.pathname).toBe("/automations/mac/a1");
  await using thread = await render(panel);
  await userEvent.click(thread.getByRole("button", { name: "Open Task one" }));
  expect(locationOf(thread)?.pathname).toBe("/automations/mac/a1");
});

it.each([
  { server: "with automations off", isLabsOn: false, held: ScheduledTaskId.make("one") },
  { server: "older than the link", isLabsOn: true, held: undefined },
])("changes nothing on a server $server", async ({ isLabsOn, held }) => {
  setup({
    isLabsOn,
    tasks: [task("one", { botId: hugo.id })],
    // What an older one leaves out is not there at all.
    automations: [
      held === undefined
        ? (({ bots: _, ...older }) => older)(automation("a1"))
        : automation("a1", { task: held, bots: [hugo.id] }),
    ],
  });
  await using settings = await render(settingsRow(task("one")));
  await expect.element(settings.getByText("Task one")).toBeVisible();
  await expect.element(settings.getByText("Open in Automations")).not.toBeInTheDocument();
  await using thread = await render(panel);
  await userEvent.click(thread.getByRole("button", { name: "Edit Task one" }));
  expect(locationOf(thread)).toMatchObject({
    pathname: "/settings/scheduled-tasks",
    search: { taskId: "one" },
  });
  await using bot = await render(botPage("hugo"));
  await expect.element(bot.getByRole("switch", { name: "Enable Task one" })).toBeVisible();
  await expect.element(bot.getByText("Automation a1")).not.toBeInTheDocument();
  expect(server.isAsked).toBe(isLabsOn);
});

it("lists a bot's automations as the tab does, those it is only a step of included", async () => {
  setup({
    tasks: [task("one", { botId: hugo.id }), task("two", { botId: hugo.id }), task("three")],
    automations: [
      automation("mine", { task: ScheduledTaskId.make("one"), bots: [hugo.id] }),
      automation("step", { trigger: "issueOpened", bots: ["lea", hugo.id], missedWhileOff: true }),
      automation("lea", { bots: ["lea", "deleted"] }),
      automation("none"),
    ],
  });
  await using screen = await render(botPage("hugo"));
  await expect.element(screen.getByText("Automation mine")).toBeVisible();
  await expect.element(screen.getByText("Automation step")).toBeVisible();
  await expect
    .element(screen.getByText("The last planned time was missed: Yunoo was off"))
    .toBeVisible();
  await expect.element(screen.getByText("Automation lea")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Automation none")).not.toBeInTheDocument();
  // Once each: the task an automation holds is that automation. One that none holds stays.
  await expect.element(screen.getByText("Task one")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Task two")).toBeVisible();
  await expect.element(screen.getByText("Task three")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Automation step" }));
  expect(locationOf(screen)?.pathname).toBe("/automations/mac/step");
});

it("lists a bot's task that no automation holds, though others do and another machine is slow", async () => {
  setup({
    machines: ["mac", "vps"],
    slow: ["vps"],
    tasks: [task("two", { botId: hugo.id })],
    automations: [automation("lea", { bots: ["lea"], task: ScheduledTaskId.make("three") })],
  });
  await using screen = await render(botPage("hugo"));
  await expect.element(screen.getByRole("switch", { name: "Enable Task two" })).toBeVisible();
  // It has no automation to open: it is changed as a task.
  await expect.element(screen.getByText("Open in Automations")).not.toBeInTheDocument();
  await expect.element(screen.getByText(/^Hugo has no automations yet/)).not.toBeInTheDocument();
  await expect.element(screen.getByText("Automation lea")).not.toBeInTheDocument();
});

it("says that a bot has no automation, and that a deleted one is not there", async () => {
  setup({ automations: [automation("lea", { bots: ["lea", "deleted"] })] });
  await using screen = await render(botPage("hugo"));
  await expect.element(screen.getByText(/^Hugo has no automations yet/)).toBeVisible();
  await using gone = await render(botPage("deleted"));
  await expect.element(gone.getByText("Bot not found")).toBeVisible();
  await expect.element(gone.getByText("Automation lea")).not.toBeInTheDocument();
});

it("says in the settings that a time was missed, not that a run failed", async () => {
  setup({});
  const missed = { lastRunStatus: "failed", lastRunError: "Missed a scheduled run" } as const;
  await using screen = await render(settingsRow(task("one", { ...missed, missedWhileOff: true })));
  await expect
    .element(screen.getByText("The last planned time was missed: Yunoo was off"))
    .toBeVisible();
  await expect.element(screen.getByText("Failed")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Missed a scheduled run")).not.toBeInTheDocument();
  // An older server says it in its own words.
  await screen.rerender(fresh(settingsRow(task("one", missed))));
  await expect.element(screen.getByText("Missed a scheduled run")).toBeVisible();
  const dot = (screen: Screen) =>
    screen.container.querySelector("[data-thread-automations-panel] .rounded-full")?.className;
  setup({ tasks: [task("one", { ...missed, missedWhileOff: true })] });
  await using thread = await render(panel);
  await expect.element(thread.getByRole("button", { name: "Edit Task one" })).toBeVisible();
  expect(dot(thread)).toContain("bg-warning");
  setup({ tasks: [task("one", missed)] });
  await using older = await render(panel);
  await expect.element(older.getByRole("button", { name: "Edit Task one" })).toBeVisible();
  expect(dot(older)).toContain("bg-destructive");
});

it.each([
  { slow: "vps", isShown: true },
  { slow: "mac", isShown: false },
])("a bot's page waits for its own machine alone: $slow is slow", async ({ isShown, slow }) => {
  setup({
    machines: ["mac", "vps"],
    slow: [slow],
    automations: [automation("mine", { bots: [hugo.id] })],
  });
  await using screen = await render(botPage("hugo"));
  const loading = screen.getByRole("status", { name: "Loading scheduled tasks…" });
  if (isShown) {
    await expect.element(screen.getByText("Automation mine").first()).toBeVisible();
    await expect.element(loading).not.toBeInTheDocument();
  } else await expect.element(loading).toBeVisible();
});

it("underlines the section of the bot's page that is open", async () => {
  setup({});
  await using screen = await render(botPage(hugo.id));
  const line = (name: string) =>
    getComputedStyle(screen.getByRole("tab", { name }).element()).borderBottomColor;
  const none = "rgba(0, 0, 0, 0)";
  await expect.poll(() => line("Automations")).not.toBe(none);
  expect(line("Memory")).toBe(none);
  await userEvent.click(screen.getByRole("tab", { name: "Memory" }));
  await expect.poll(() => line("Memory")).not.toBe(none);
  expect(line("Automations")).toBe(none);
});
