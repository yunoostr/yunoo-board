import type { Bot, BotGroupId, BotId, EnvironmentId, ProjectId, ThreadId } from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { SharedTooltipProvider } from "../ui/shared-tooltip";

import "~/index.css";
import { act, fakeTimers, render } from "../../../test/render";

const ENV = "primary" as EnvironmentId;
const bot = (id: string, name: string) =>
  ({
    id: id as BotId,
    name,
    role: "",
    picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
    projects: [],
    model: null,
    effort: null,
    permissions: "full-access",
    skills: [],
    mergesAlone: false,
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  }) satisfies Bot;
const arthur = {
  ...bot("arthur", "Arthur"),
  role: "Reviews pull requests",
  projects: ["p1" as ProjectId],
};
const camille = bot("camille", "Camille");
const bob = bot("bob", "Bob");
const GROUP = "pole-dev" as BotGroupId;

const botsState = vi.hoisted(() => ({
  /** Nothing is known yet: the environments the sidebar still waits for. */
  waiting: [] as ReadonlyArray<{ key: string; label: string | null }>,
  notes: [] as ReadonlyArray<{ key: string; label: string; kind: "away" | "hidden" | "failed" }>,
  arthurMain: null as string | null,
}));
const layoutState = vi.hoisted(() => ({ live: true, away: false, save: vi.fn() }));

const update = vi.hoisted(() => vi.fn());
const mail = vi.hoisted(() => ({ current: [] as ReadonlyArray<object> }));
vi.mock(import("~/state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: (() => update) as never,
}));

vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useSidebarBots: () =>
    botsState.waiting.length > 0
      ? {
          entries: [],
          lists: [],
          waiting: botsState.waiting,
          unanswered: botsState.waiting,
          notes: [],
          nobody: false,
        }
      : {
          entries: [
            { environmentId: ENV, bot: camille },
            {
              environmentId: ENV,
              bot:
                botsState.arthurMain === null
                  ? arthur
                  : { ...arthur, mainThreadId: botsState.arthurMain as ThreadId },
            },
            { environmentId: ENV, bot: bob },
          ],
          lists: [
            {
              environmentId: ENV,
              live: layoutState.live,
              away: layoutState.away,
              layout: {
                ungrouped: [camille.id],
                groups: [{ id: GROUP, name: "Dev", botIds: [arthur.id, bob.id] }],
              },
            },
          ],
          waiting: [],
          unanswered: [],
          notes: botsState.notes,
          nobody: false,
        },
  useBotsOf: () => ({ bots: [camille, arthur, bob] }) as never,
  useSaveBotLayout: () => layoutState.save,
  useBotMail: () => mail.current as never,
  useCanCreateBot: () => true,
}));
const menu = vi.hoisted(() => ({ show: vi.fn() }));
vi.mock(import("~/localApi"), async (importOriginal) => ({
  ...(await importOriginal()),
  readLocalApi: () => ({ contextMenu: { show: menu.show } }) as never,
}));
const shells = vi.hoisted(() => ({ current: [] as ReadonlyArray<object> }));
vi.mock(import("~/state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useVisibleThreadShells: () => shells.current as never,
}));

import { botTaskKey, useBotListStore } from "~/botListStore";
import { SidebarProvider } from "../ui/sidebar";
import { SidebarBotsSection } from "./SidebarBotsSection";

const props = {
  onOpenAll: vi.fn(),
  onOpenBot: vi.fn(),
  onOpenThread: vi.fn(),
  threadActions: {
    onContextMenu: vi.fn(),
    onGroupContextMenu: vi.fn(),
    renamingThreadKey: null,
    renamingTitle: "",
    onRenameTitleChange: vi.fn(),
    onCommitRename: vi.fn(),
    onCancelRename: vi.fn(),
    projectOf: vi.fn(() => null),
  },
  onCreateBot: vi.fn(),
  projectScope: null,
};

const reset = () => {
  useBotListStore.setState({
    collapsedGroups: [],
    collapsedBots: [],
    openTasks: {},
    openThreadGroups: {},
  });
  props.threadActions.onGroupContextMenu.mockClear();
  shells.current = [];
  mail.current = [];
  botsState.waiting = [];
  botsState.notes = [];
  botsState.arthurMain = null;
  layoutState.live = true;
  layoutState.away = false;
  layoutState.save.mockClear();
};

/** Where a drag moved the row, in px; `null` before dnd-kit has picked it up. */
const dragged = (row: Element) =>
  row.closest("li")?.className.includes("shadow-md") ? row.closest("li")?.style.transform : null;

/** A drag by pointer events, which is what dnd-kit's pointer sensor listens to. */
function pointer(type: string, clientX: number, clientY: number) {
  return new PointerEvent(type, {
    clientX,
    clientY,
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
    button: 0,
    buttons: type === "pointerup" ? 0 : 1,
    bubbles: true,
    cancelable: true,
  });
}

/** Presses on `from` and moves a few px, which is enough for dnd-kit to pick the row up. */
function pickUp(from: Element) {
  const start = from.getBoundingClientRect();
  const x = start.x + 40;
  const y = start.y + start.height / 2;
  from.dispatchEvent(pointer("pointerdown", x, y));
  document.dispatchEvent(pointer("pointermove", x, y + 8));
  return { x, y };
}

/** Moves `from` onto `to` and drops it there; resolves once dnd-kit has seen the whole move. */
async function drag(from: Element, to: Element) {
  const { x } = pickUp(from);
  await vi.waitFor(() => expect(dragged(from)).not.toBeNull());
  const end = to.getBoundingClientRect();
  const toY = end.y + end.height / 2;
  document.dispatchEvent(pointer("pointermove", x, toY));
  // The row slides to the slot of the row it is over.
  await vi.waitFor(() => expect(dragged(from)).not.toBe("translate3d(0px, 0px, 0px)"));
  document.dispatchEvent(pointer("pointerup", x, toY));
}

it("lists the ungrouped bots first, then each group with its bots", async () => {
  reset();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  const names = [...screen.container.querySelectorAll("[data-testid^=sidebar-bot-]")]
    .map((node) => node.getAttribute("data-testid"))
    .filter((id) => id === "sidebar-bot-camille" || id === "sidebar-bot-arthur");
  expect(names).toEqual(["sidebar-bot-camille", "sidebar-bot-arthur"]);
  await expect.element(screen.getByRole("button", { name: /Dev/ })).toBeInTheDocument();
});

it("holds the bots' place with grey rows of their height, then says who does not answer", async () => {
  using _timers = fakeTimers();
  reset();
  const section = (
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>
  );
  await using bots = await render(section);
  const height = bots.container
    .querySelector("[data-testid=sidebar-bot-camille]")!
    .getBoundingClientRect().height;
  await bots.unmount();
  botsState.waiting = [{ key: ENV, label: "Laptop" }];
  await using screen = await render(section);
  const loading = () => screen.container.querySelector("[data-testid=sidebar-bots-loading]");
  expect(loading()?.firstElementChild?.getBoundingClientRect().height).toBe(height);
  expect(screen.container.textContent).not.toContain("Nobody here");
  expect(screen.container.textContent).not.toContain("not answering");
  await act(() => vi.advanceTimersByTime(10_000));
  expect(loading()).toBeNull();
  expect(screen.container.textContent).toContain("Laptop is not answering yet.");
  expect(screen.container.textContent).not.toContain("Nobody here");
});

it("lists the last known bots of a disconnected machine, but opens none", async () => {
  reset();
  layoutState.live = false;
  layoutState.away = true;
  botsState.notes = [{ key: ENV, label: "Laptop", kind: "away" }];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await expect
    .element(screen.getByText("Laptop is disconnected. These are its last known bots."))
    .toBeInTheDocument();
  await expect.element(screen.getByTestId("sidebar-bot-camille")).toBeDisabled();
});

it("folds a group and keeps it for the next launch", async () => {
  reset();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await screen.getByRole("button", { name: /Dev/ }).click();
  expect(screen.container.querySelector("[data-testid=sidebar-bot-arthur]")).toBeNull();
  expect(screen.container.querySelector("[data-testid=sidebar-bot-camille]")).not.toBeNull();
  const saved = JSON.parse(localStorage.getItem("yunoo:bot-list:v1") ?? "{}");
  expect(saved.state.collapsedGroups).toHaveLength(1);
});

it("saves a drag once the saved layout has arrived", async () => {
  reset();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  const row = (id: string) => screen.container.querySelector(`[data-testid=sidebar-bot-${id}]`)!;
  await drag(row("camille"), row("arthur"));
  await vi.waitFor(() => expect(layoutState.save).toHaveBeenCalledTimes(1));
  const [environmentId, layout] = layoutState.save.mock.calls[0] ?? [];
  expect(environmentId).toBe(ENV);
  expect(layout.groups[0].botIds).toEqual([camille.id, arthur.id, bob.id]);
  expect(layout.ungrouped).toEqual([]);
});

it("keeps a dragged row inside the list, without a sideways offset", async () => {
  reset();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  const row = (id: string) => screen.container.querySelector(`[data-testid=sidebar-bot-${id}]`)!;
  const { x, y } = pickUp(row("arthur"));
  await vi.waitFor(() => expect(dragged(row("arthur"))).not.toBeNull());
  document.dispatchEvent(pointer("pointermove", x + 120, y + 14));
  await vi.waitFor(() => expect(dragged(row("arthur"))).toMatch(/^translate3d\(0px, 14px/));
  document.dispatchEvent(pointer("pointerup", x + 120, y + 14));
});

it("keeps the bots in place until the saved layout has arrived", async () => {
  reset();
  layoutState.live = false;
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  const row = (id: string) => screen.container.querySelector(`[data-testid=sidebar-bot-${id}]`)!;
  const { x, y } = pickUp(row("camille"));
  await expect(
    vi.waitFor(() => expect(dragged(row("camille"))).not.toBeNull(), { timeout: 300 }),
  ).rejects.toThrow();
  document.dispatchEvent(pointer("pointerup", x, y + 60));
  expect(layoutState.save).not.toHaveBeenCalled();
});

it("shows a grip on each row once the layout is saved, without moving the rows", async () => {
  reset();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  const grip = screen.container.querySelector("[data-testid=sidebar-grip-arthur]");
  expect(grip).not.toBeNull();
  expect(screen.container.querySelector("[data-testid=sidebar-bot-arthur]")?.className).toContain(
    "ps-3",
  );
});

it("shows no grip and no drag on a server too old to save a layout", async () => {
  reset();
  layoutState.live = false;
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  expect(screen.container.querySelector("[data-testid^=sidebar-grip-]")).toBeNull();
  const row = screen.container.querySelector("[data-testid=sidebar-bot-camille]")!;
  expect(row.className).toContain("ps-3");
  const { x, y } = pickUp(row);
  await expect(
    vi.waitFor(() => expect(dragged(row)).not.toBeNull(), { timeout: 300 }),
  ).rejects.toThrow();
  document.dispatchEvent(pointer("pointerup", x, y + 60));
  expect(layoutState.save).not.toHaveBeenCalled();
});

const task = (id: string, fields: object = {}) => ({
  id,
  title: id,
  environmentId: ENV,
  projectId: "project",
  settledAt: null,
  archivedAt: null,
  deletedAt: null,
  settledOverride: null,
  source: { latestVisibleMessage: null, botId: arthur.id },
  lineage: {},
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  pendingSubagentRequest: null,
  latestRun: { status: "completed", completedAt: "2026-12-10T10:00:00.000Z" },
  lastVisitedAt: "2026-12-10T10:01:00.000Z",
  runtime: null,
  pullRequests: [],
  ...fields,
});
const pullRequest = (state: "open" | "merged") => ({
  host: "github.com",
  repository: "atelier/boutique",
  number: 44,
  url: "https://github.com/atelier/boutique/pull/44",
  source: "agent",
  linkedAt: "2026-12-10T09:00:00.000Z",
  stack: null,
  snapshot: {
    state,
    isDraft: false,
    mergedAt: state === "merged" ? "2026-12-10T10:00:00.000Z" : null,
  },
});
const done = { pullRequests: [pullRequest("merged")] };
const failedRun = { status: "failed", completedAt: "2026-12-10T10:00:00.000Z" };
/** Unfolds the bot's done tasks, which a row keeps behind "N done". */
const showDone = async (screen: {
  getByTestId: (id: string) => { click: () => Promise<void> };
}) => {
  await screen.getByTestId(`sidebar-bot-done-${arthur.id}`).click();
};
const subagent = (id: string, parent: string, fields: object = {}) =>
  task(id, { lineage: { parentThreadId: parent, relationshipToParent: "subagent" }, ...fields });

it("folds subagents under their parent, and opens them when one waits for you", async () => {
  reset();
  shells.current = [task("parent", done), subagent("child", "parent")];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await showDone(screen);
  await expect.element(screen.getByTestId("sidebar-bot-thread-parent")).toBeInTheDocument();
  expect(screen.container.querySelector("[data-testid=sidebar-bot-thread-child]")).toBeNull();
  await screen.getByTestId("sidebar-bot-thread-toggle-parent").click();
  await expect.element(screen.getByTestId("sidebar-bot-thread-child")).toBeInTheDocument();
});

it("opens the subagents of a task on its own once one asks for approval", async () => {
  reset();
  shells.current = [task("parent"), subagent("child", "parent", { hasPendingApprovals: true })];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await expect.element(screen.getByTestId("sidebar-bot-thread-child")).toBeInTheDocument();
  await expect
    .element(screen.getByTestId("sidebar-bot-thread-child").getByRole("img"))
    .toHaveAccessibleName("Waiting for your answer");
});

it("keeps a subagent at the root, naming its parent, when the parent is archived", async () => {
  reset();
  shells.current = [
    task("parent", { archivedAt: "2026-12-10T10:00:00.000Z" }),
    subagent("child", "parent"),
  ];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await expect
    .element(screen.getByTestId("sidebar-bot-thread-orphan-child"))
    .toHaveTextContent("Subagent of parent");
});

it("lists the threads a bot's task opened with create_threads right under the bot", async () => {
  reset();
  const worker = (id: string, fields: object = {}) =>
    task(id, {
      source: {
        latestVisibleMessage: null,
        originBot: { botId: arthur.id },
        spawnedBy: { threadId: "launcher" },
      },
      ...fields,
    });
  shells.current = [
    task("launcher", { settledAt: "2026-12-10T10:00:00.000Z" }),
    worker("bound", { runtime: { status: "running" } }),
    worker("keyboard", { hasPendingUserInput: true }),
  ];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  const bound = screen.getByTestId("sidebar-bot-thread-bound");
  await expect.element(bound).toBeInTheDocument();
  const keyboard = screen.getByTestId("sidebar-bot-thread-keyboard");
  await expect.element(keyboard.getByRole("img")).toHaveAccessibleName("Waiting for your answer");
  // Both at the level of the bot's tasks, not under the settled task that opened them.
  const list = bound.element().closest("li")?.parentElement;
  expect(keyboard.element().closest("li")?.parentElement).toBe(list);
  expect(list?.closest("li")?.querySelector("[data-testid=sidebar-bot-arthur]")).not.toBeNull();
  expect(screen.container.querySelector("[data-testid=sidebar-bot-thread-launcher]")).toBeNull();
  expect(screen.container.querySelector("[data-testid^=sidebar-bot-thread-toggle-]")).toBeNull();
});

it("shows a decision of a subagent on its parent the user folded", async () => {
  reset();
  shells.current = [task("parent"), subagent("child", "parent", { hasPendingApprovals: true })];
  useBotListStore.setState({ openTasks: { [botTaskKey(ENV, "parent" as ThreadId)]: false } });
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await expect
    .element(screen.getByTestId("sidebar-bot-thread-parent").getByRole("img"))
    .toHaveAccessibleName("Waiting for your answer");
  expect(screen.container.querySelector("[data-testid=sidebar-bot-thread-child]")).toBeNull();
});

// regression: the row picked its thread by the old status, which knows neither a plan nor a failure
it.each([
  [
    "a plan of the parent over work",
    {
      interactionMode: "plan",
      hasActionableProposedPlan: true,
      latestRun: { runId: "run-1", status: "completed", completedAt: "2026-12-10T10:00:00.000Z" },
    },
    { runtime: { status: "running" } },
    "Waiting for your answer",
  ],
  [
    "a failure of the parent over work",
    { latestRun: failedRun },
    { runtime: { status: "running" } },
    "Failed",
  ],
  ["a failure of a subagent over a done parent", done, { latestRun: failedRun }, "Failed"],
])("shows on a folded task %s", async (_name, parent, child, state) => {
  reset();
  shells.current = [task("parent", parent), subagent("child", "parent", child)];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await expect
    .element(screen.getByTestId("sidebar-bot-thread-parent").getByRole("img"))
    .toHaveAccessibleName(state);
  expect(screen.container.querySelector("[data-testid=sidebar-bot-thread-child]")).toBeNull();
  // Opened, each row says its own state.
  await screen.getByTestId("sidebar-bot-thread-toggle-parent").click();
  await expect.element(screen.getByTestId("sidebar-bot-thread-child")).toBeInTheDocument();
});

it("shows a thread as its dot and its title, and says on hover which bot it waits on", async () => {
  reset();
  shells.current = [task("asking")];
  mail.current = [
    {
      id: "m1",
      type: "question",
      fromBotId: arthur.id,
      fromThreadId: "asking",
      toBotId: camille.id,
      inReplyTo: null,
    },
  ];
  await using screen = await render(
    <SidebarProvider>
      <SharedTooltipProvider>
        <SidebarBotsSection {...props} />
      </SharedTooltipProvider>
    </SidebarProvider>,
  );
  const row = screen.getByTestId("sidebar-bot-thread-asking");
  await expect.element(row).toHaveAccessibleName("Replied asking Waiting on Camille");
  // The dot is the one picture, and no word is on screen but the title.
  expect(row.element().querySelectorAll("svg, img")).toHaveLength(1);
  const words = [...row.element().querySelectorAll("span")].filter(
    (element) => element.childElementCount === 0 && element.closest(".sr-only") === null,
  );
  expect(words.map((element) => element.textContent)).toEqual(["asking"]);
  screen.getByTestId("sidebar-bot-fold-arthur").element().focus();
  await userEvent.keyboard("{Tab}");
  await expect.poll(() => document.body.innerText).toContain("Replied\nWaiting on Camille");
});

it("gives each state its own dot", async () => {
  reset();
  const ended = (status: string) => ({
    latestRun: { status, completedAt: "2026-12-10T10:00:00.000Z" },
  });
  shells.current = [
    task("input", { hasPendingUserInput: true }),
    task("failed", ended("failed")),
    task("working", { runtime: { status: "running" } }),
    task("queued", {
      latestRun: null,
      source: {
        latestVisibleMessage: null,
        botId: arthur.id,
        queue: { queuedAt: "2026-12-10T10:00:00.000Z", waitsFor: [], hold: { type: "place" } },
      },
    }),
    task("done", done),
    task("review", { pullRequests: [pullRequest("open")] }),
    task("stopped", ended("interrupted")),
    task("replied"),
  ];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  // Only the merged one is folded: the one in review stays in view.
  await expect
    .element(screen.getByTestId(`sidebar-bot-done-${arthur.id}`))
    .toHaveTextContent("1 done thread");
  await showDone(screen);
  const names = {
    input: "Waiting for your answer",
    failed: "Failed",
    working: "Working",
    queued: "Queued",
    done: "Done",
    review: "In review",
    stopped: "Stopped",
    replied: "Replied",
  };
  const shapes = new Set<string>();
  for (const [id, name] of Object.entries(names)) {
    const dot = screen.getByTestId(`sidebar-bot-thread-${id}`).getByRole("img");
    await expect.element(dot).toHaveAccessibleName(name);
    shapes.add(dot.element().innerHTML);
  }
  // No two states differ by their color alone.
  expect(shapes.size).toBe(8);
});

it("sets the title of an unread thread in bold, and says so to a screen reader", async () => {
  reset();
  shells.current = [task("news", { lastVisitedAt: "2026-12-10T09:00:00.000Z" }), task("read")];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await expect
    .element(screen.getByTestId("sidebar-bot-thread-news"))
    .toHaveAccessibleName("Replied news Unread");
  await expect
    .element(screen.getByTestId("sidebar-bot-thread-read"))
    .toHaveAccessibleName("Replied read");
  expect(screen.getByText("news", { exact: true }).element().className).toContain("font-semibold");
  expect(screen.getByText("read", { exact: true }).element().className).not.toContain(
    "font-semibold",
  );
});

const rightClick = (element: Element) =>
  element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));

it("opens the thread list's menu on a right-click on a bot thread", async () => {
  reset();
  props.threadActions.onContextMenu.mockReset();
  menu.show.mockReset();
  shells.current = [task("parent")];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await expect.element(screen.getByTestId("sidebar-bot-thread-parent")).toBeInTheDocument();
  rightClick(screen.getByTestId("sidebar-bot-thread-parent").element());
  expect(props.threadActions.onContextMenu).toHaveBeenCalledWith(
    { environmentId: ENV, threadId: "parent" },
    expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }),
    expect.anything(),
  );
  expect(menu.show).not.toHaveBeenCalled();
});

it("has no Bots header to fold, and starts a bot or opens the Bots page from below the list", async () => {
  reset();
  props.onCreateBot.mockClear();
  props.onOpenAll.mockClear();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await expect.element(screen.getByTestId("sidebar-bot-camille")).toBeInTheDocument();
  expect(screen.container.querySelector("[data-testid=sidebar-bots-header]")).toBeNull();
  await screen.getByRole("button", { name: "New bot" }).click();
  expect(props.onCreateBot).toHaveBeenCalledOnce();
  await screen.getByRole("button", { name: "All bots" }).click();
  expect(props.onOpenAll).toHaveBeenCalledOnce();
});

it("lists the pinned threads above the bots, one line each, with the face of their bot", async () => {
  reset();
  props.onOpenThread.mockClear();
  const pinned = [
    task("pinned-task", { pinnedAt: "2026-12-22T09:00:00.000Z" }),
    task("pinned-plain", {
      source: { latestVisibleMessage: null },
      pinnedAt: "2026-12-22T08:00:00.000Z",
    }),
    // Its bot was deleted: the row stays, without a face.
    task("pinned-orphan", {
      source: { latestVisibleMessage: null, botId: "ghost" },
      pinnedAt: "2026-12-22T07:00:00.000Z",
    }),
  ];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} pinned={pinned as never} />
    </SidebarProvider>,
  );
  const rows = [...screen.container.querySelectorAll("[data-testid^=sidebar-pinned-thread-]")];
  expect(rows.map((row) => row.getAttribute("data-testid"))).toEqual([
    "sidebar-pinned-thread-pinned-task",
    "sidebar-pinned-thread-pinned-plain",
    "sidebar-pinned-thread-pinned-orphan",
  ]);
  const firstBot = screen.container.querySelector("[data-testid=sidebar-bot-camille]");
  expect(
    rows[2]!.compareDocumentPosition(firstBot!) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  await expect
    .element(
      screen.getByTestId("sidebar-pinned-thread-pinned-task").getByRole("img", { name: "Arthur" }),
    )
    .toBeInTheDocument();
  expect(rows[1]!.querySelector('[role=img][aria-label="Arthur"]')).toBeNull();
  await screen.getByTestId("sidebar-pinned-thread-pinned-orphan").click();
  expect(props.onOpenThread).toHaveBeenCalledWith(
    expect.objectContaining({ threadId: "pinned-orphan" }),
  );
});

const scoped = {
  ...props,
  projectScope: { name: "yunoo", refs: [{ environmentId: ENV, projectId: "p1" as ProjectId }] },
};

it("lists only the bots linked to the chosen project, and hides the group left empty", async () => {
  reset();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...scoped} />
    </SidebarProvider>,
  );
  await expect.element(screen.getByTestId("sidebar-bot-arthur")).toBeInTheDocument();
  expect(screen.container.querySelector("[data-testid=sidebar-bot-camille]")).toBeNull();
  expect(screen.container.querySelector("[data-testid=sidebar-bot-bob]")).toBeNull();
  // Arthur keeps the Dev group alive.
  expect(screen.container.querySelector(`[data-testid=sidebar-bot-group-${GROUP}]`)).not.toBeNull();
});

it("says no bot works on a project without one, and offers the project's bots on the list's background", async () => {
  reset();
  menu.show.mockReset();
  update.mockReset();
  const empty = {
    ...scoped,
    projectScope: { name: "other", refs: [{ environmentId: ENV, projectId: "p9" as ProjectId }] },
  };
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...empty} />
    </SidebarProvider>,
  );
  await expect
    .element(screen.getByText("No bot in other. Right-click the list to add some."))
    .toBeInTheDocument();
  menu.show.mockResolvedValueOnce("project-bot:0");
  rightClick(screen.getByTestId("sidebar-bots").element());
  await vi.waitFor(() =>
    expect(update).toHaveBeenCalledWith({
      environmentId: ENV,
      input: { id: camille.id, addProjects: ["p9"] },
    }),
  );
  expect(menu.show.mock.calls[0]?.[0]?.[0]).toMatchObject({
    label: "Bots of other",
    children: [
      { label: "Camille", checked: false },
      { label: "Arthur", checked: false },
      { label: "Bob", checked: false },
    ],
  });
});

it("unchecks a linked bot with removeProjects, and offers Remove from on its own menu", async () => {
  reset();
  menu.show.mockReset();
  update.mockReset();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...scoped} />
    </SidebarProvider>,
  );
  menu.show.mockResolvedValueOnce("remove-from-project");
  rightClick(screen.getByTestId("sidebar-bot-arthur").element());
  await vi.waitFor(() =>
    expect(update).toHaveBeenCalledWith({
      environmentId: ENV,
      input: { id: arthur.id, removeProjects: ["p1"] },
    }),
  );
  expect(menu.show.mock.calls[0]?.[0]?.[0]).toMatchObject({ label: "Remove from yunoo" });
  menu.show.mockResolvedValueOnce("project-bot:1");
  rightClick(screen.getByTestId("sidebar-bots").element());
  await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
  expect(update).toHaveBeenLastCalledWith({
    environmentId: ENV,
    input: { id: arthur.id, removeProjects: ["p1"] },
  });
});

it("opens no menu on the list's background when all projects are shown", async () => {
  reset();
  menu.show.mockReset();
  update.mockReset();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await expect.element(screen.getByTestId("sidebar-bot-camille")).toBeInTheDocument();
  rightClick(screen.getByTestId("sidebar-bots").element());
  expect(menu.show).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});

it("says nothing about an empty project until the bots have loaded", async () => {
  reset();
  botsState.waiting = [{ key: ENV, label: "Laptop" }];
  const empty = {
    ...props,
    projectScope: { name: "other", refs: [{ environmentId: ENV, projectId: "p9" as ProjectId }] },
  };
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...empty} />
    </SidebarProvider>,
  );
  expect(screen.container.textContent).not.toContain("No bot in other");
});

it("lists only the tasks of the chosen project under a bot linked to several", async () => {
  reset();
  shells.current = [task("in-p1", { projectId: "p1" }), task("in-p2", { projectId: "p2" })];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...scoped} />
    </SidebarProvider>,
  );
  await expect.element(screen.getByTestId("sidebar-bot-thread-in-p1")).toBeInTheDocument();
  expect(screen.container.querySelector("[data-testid=sidebar-bot-thread-in-p2]")).toBeNull();
});

it("counts the bot's main chat on its row, and opens it from the row", async () => {
  reset();
  props.onOpenBot.mockClear();
  botsState.arthurMain = "main";
  // The chat is in no project, and is not one of the bot's tasks.
  shells.current = [task("main", { projectId: "scratch", hasPendingApprovals: true })];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  // The count sits in the bouille's badge, which carries the row's status.
  const face = screen.getByRole("img", { name: "1 waiting for you" });
  await expect.element(face).toBeInTheDocument();
  expect(face.element().querySelector("text")?.textContent).toBe("1");
  expect(screen.container.querySelector("[role=status][aria-label]")).toBeNull();
  expect(screen.container.querySelector("[data-testid=sidebar-bot-thread-main]")).toBeNull();
  await screen.getByTestId("sidebar-bot-arthur").click();
  expect(props.onOpenBot).toHaveBeenCalledWith(ENV, expect.objectContaining({ id: arthur.id }));
});

it("keeps a failed bot's questions on its red badge and says both", async () => {
  reset();
  botsState.arthurMain = "main";
  // A failure counts for two minutes: pin the clock 30 s after it.
  vi.setSystemTime(Date.parse("2026-12-22T10:00:00Z"));
  const failed = { status: "failed", completedAt: "2026-12-22T09:59:30Z" };
  shells.current = [
    task("main", { projectId: "scratch", hasPendingApprovals: true }),
    task("broken", { latestRun: failed }),
  ];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  const face = screen.getByRole("img", { name: "Error, 1 waiting for you" });
  await expect.element(face).toBeInTheDocument();
  expect(face.element().querySelector("svg")?.getAttribute("data-state")).toBe("error");
  expect(face.element().querySelector("text")?.textContent).toBe("1");
  // A screen reader hears the count once, from a live region outside the row's button.
  const row = screen.getByTestId("sidebar-bot-arthur").element().closest("li");
  const status = row?.querySelector('[role="status"].sr-only');
  expect(status?.textContent).toBe("Arthur: 1 waiting for you");
  expect(status?.closest("button")).toBeNull();
  vi.useRealTimers();
});

it("shows the bot's state, then its last message on one line, under its name", async () => {
  reset();
  botsState.arthurMain = "main";
  shells.current = [
    task("main", {
      projectId: "scratch",
      hasPendingApprovals: true,
      source: {
        botId: arthur.id,
        latestVisibleMessage: {
          id: "message-latest",
          text: "Which  branch\nshould I use?",
          role: "assistant",
          updatedAt: DateTime.makeUnsafe("2026-12-22T09:41:00.000Z"),
        },
      },
    }),
  ];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  const row = screen.getByTestId("sidebar-bot-arthur");
  await expect
    .poll(() => row.element().textContent)
    .toContain("Your turn · Which branch should I use?");
  // The state is said once, by the face; the colored word is for the eyes.
  expect(row.element().querySelector("[aria-hidden].text-warning-foreground")?.textContent).toBe(
    "Your turn",
  );
});

it("shows the bot's role when it has said nothing yet", async () => {
  reset();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await expect
    .poll(() => screen.getByTestId("sidebar-bot-arthur").element().textContent)
    .toContain("Reviews pull requests");
});

it("keeps a bot's finished tasks behind one row that unfolds them in place", async () => {
  reset();
  shells.current = [task("asking", { hasPendingUserInput: true }), task("finished", done)];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await expect.element(screen.getByTestId("sidebar-bot-thread-asking")).toBeInTheDocument();
  expect(screen.container.querySelector("[data-testid=sidebar-bot-thread-finished]")).toBeNull();
  const toggle = screen.getByTestId(`sidebar-bot-done-${arthur.id}`);
  await expect.element(toggle).toHaveTextContent("1 done thread");
  await toggle.click();
  await expect.element(screen.getByTestId("sidebar-bot-thread-finished")).toBeInTheDocument();
  await expect.element(toggle).toHaveTextContent("Hide the 1 done thread");
  await toggle.click();
  expect(screen.container.querySelector("[data-testid=sidebar-bot-thread-finished]")).toBeNull();
});

it("marks the row of the bot whose chat is open, and shows a bot's shortcut while asked", async () => {
  reset();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection
        {...props}
        selectedBotKey={`bot:${ENV}:${arthur.id}`}
        jumpLabelByBotKey={new Map([[`bot:${ENV}:${camille.id}`, "⌘1"]])}
      />
    </SidebarProvider>,
  );
  await expect
    .element(screen.getByTestId("sidebar-bot-arthur"))
    .toHaveAttribute("aria-current", "page");
  expect(screen.getByTestId("sidebar-bot-camille").element().hasAttribute("aria-current")).toBe(
    false,
  );
  await expect
    .poll(() => screen.getByTestId("sidebar-bot-camille").element().textContent)
    .toContain("⌘1");
});

it("folds a bot's threads under the chevron by its name, kept, without opening the bot", async () => {
  reset();
  props.onOpenBot.mockClear();
  shells.current = [task("asking", { hasPendingUserInput: true })];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await expect.element(screen.getByTestId("sidebar-bot-thread-asking")).toBeInTheDocument();
  // A bot with no thread under it has no chevron.
  expect(screen.container.querySelector("[data-testid=sidebar-bot-fold-camille]")).toBeNull();
  const fold = screen.getByRole("button", { name: "Hide Arthur's tasks" });
  await fold.click();
  expect(screen.container.querySelector("[data-testid=sidebar-bot-thread-asking]")).toBeNull();
  expect(props.onOpenBot).not.toHaveBeenCalled();
  expect(useBotListStore.getState().collapsedBots).toEqual([`${ENV}\u0000${arthur.id}`]);
  // From the keyboard too; folded, the face still says the question waits.
  const unfold = screen.getByRole("button", { name: "Show Arthur's tasks" });
  await expect.element(unfold).toHaveAttribute("aria-expanded", "false");
  unfold.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByTestId("sidebar-bot-thread-asking")).toBeInTheDocument();
  expect(props.onOpenBot).not.toHaveBeenCalled();
});

// regression: the row's name read "1 waiting for youArthur", the state glued to the name
it("names a bot's row with spaces between the state, the name, the time and the message", async () => {
  reset();
  botsState.arthurMain = "main";
  shells.current = [task("main", { projectId: "scratch", hasPendingApprovals: true })];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await expect
    .element(screen.getByTestId("sidebar-bot-arthur"))
    .toHaveAccessibleName("1 waiting for you Arthur");
  shells.current = [
    task("main", {
      projectId: "scratch",
      hasPendingApprovals: true,
      source: {
        botId: arthur.id,
        latestVisibleMessage: {
          id: "message-latest",
          text: "Which branch?",
          role: "assistant",
          updatedAt: DateTime.makeUnsafe("2026-12-22T09:41:00.000Z"),
        },
      },
    }),
  ];
  await screen.rerender(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  // The time follows the browser's zone and language: only its place is checked.
  await expect
    .element(screen.getByTestId("sidebar-bot-arthur"))
    .toHaveAccessibleName(/^1 waiting for you Arthur \S.* Which branch\?$/);
});

const projectNamed = (name: string, text: string, color: "amber" | "blue") => ({
  project: {
    environmentId: ENV,
    workspaceRoot: `/work/${name}`,
    title: name,
    faviconPath: null,
    projectIcon: { kind: "monogram" as const, text, color },
  },
  fallbacks: [],
  name,
});

it("shows each thread's project at the end of its row, its full name read aloud and on focus", async () => {
  reset();
  // Same initials, told apart by their names.
  const vitrine = projectNamed("site-vitrine", "SV", "amber");
  const ventes = projectNamed("suivi-ventes", "SV", "blue");
  shells.current = [
    task("tarifs", { hasPendingUserInput: true }),
    task("export", { hasPendingUserInput: true }),
    task("note", { hasPendingUserInput: true }),
  ];
  await using screen = await render(
    <SidebarProvider>
      <SharedTooltipProvider>
        <SidebarBotsSection
          {...props}
          threadActions={{
            ...props.threadActions,
            projectOf: (thread) =>
              thread.id === "tarifs" ? vitrine : thread.id === "export" ? ventes : null,
          }}
        />
      </SharedTooltipProvider>
    </SidebarProvider>,
  );
  await expect
    .element(screen.getByTestId("sidebar-bot-thread-tarifs"))
    .toHaveAccessibleName("Waiting for your answer tarifs site-vitrine");
  await expect
    .element(screen.getByTestId("sidebar-bot-thread-export"))
    .toHaveAccessibleName("Waiting for your answer export suivi-ventes");
  // A thread with no project shows no icon.
  expect(
    screen.container.querySelector("[data-testid=sidebar-bot-thread-project-note]"),
  ).toBeNull();
  // The icon is 16 px and does not shrink.
  const icon = screen
    .getByTestId("sidebar-bot-thread-project-tarifs")
    .element()
    .querySelector("[data-slot=project-monogram]");
  expect(icon?.className).toContain("size-4");
  expect(icon?.className).toContain("shrink-0");
  // Keyboard focus shows the name in the row's tooltip.
  screen.getByTestId("sidebar-bot-fold-arthur").element().focus();
  await userEvent.keyboard("{Tab}");
  await expect.element(screen.getByTestId("sidebar-bot-thread-tarifs")).toHaveFocus();
  // The tooltip renders outside the list, in the app's one shared popup.
  await vi.waitFor(() =>
    expect(
      [...document.body.querySelectorAll("*")].some(
        (element) =>
          element.childElementCount === 0 &&
          element.textContent === "Waiting for your answer\nsite-vitrine" &&
          !screen.container.contains(element),
      ),
    ).toBe(true),
  );
});

it("keeps every task title aligned, with or without a status dot", async () => {
  reset();
  shells.current = [task("asking", { hasPendingUserInput: true }), task("finished", done)];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await showDone(screen);
  const titleLeft = (id: string) =>
    screen.getByText(id, { exact: true }).element().getBoundingClientRect().left;
  await expect.element(screen.getByTestId("sidebar-bot-thread-finished")).toBeInTheDocument();
  expect(titleLeft("finished")).toBe(titleLeft("asking"));
});

it("puts a pinned thread's project before the face of its bot", async () => {
  reset();
  const vitrine = projectNamed("site-vitrine", "SV", "amber");
  shells.current = [];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection
        {...props}
        pinned={[task("pinned-one", { pinnedAt: "2026-12-22T08:00:00.000Z" }) as never]}
        threadActions={{ ...props.threadActions, projectOf: () => vitrine }}
      />
    </SidebarProvider>,
  );
  const row = screen.getByTestId("sidebar-pinned-thread-pinned-one");
  await expect.element(row).toBeInTheDocument();
  const project = row.getByTestId("sidebar-bot-thread-project-pinned-one").element();
  const face = row.getByRole("img", { name: "Arthur" }).element();
  expect(project.compareDocumentPosition(face) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

/** A thread of the group `id`, made `minute` minutes into the hour. */
const grouped = (group: string, id: string, minute: number, fields: object = {}) =>
  task(id, {
    group: { id: group, name: `Group ${group}` },
    createdAt: `2026-12-10T08:0${minute}:00.000Z`,
    ...fields,
  });
const closed = { settledOverride: "settled", settledAt: "2026-12-10T10:00:00.000Z" };
const headingId = (group: string) => `sidebar-bot-thread-group-${group}`;
/** The threads, the headings and "N done" under the bot, from top to bottom. */
const listed = (container: Element) =>
  [
    ...container.querySelectorAll(
      "[data-testid^=sidebar-bot-thread-]:not([data-testid*=toggle]), [data-testid^=sidebar-bot-done-]",
    ),
  ].map((row) => row.getAttribute("data-testid")!.replace(/^sidebar-bot-(thread-)?/, ""));

it("lists a bot's threads by group, all of them, and keeps the others as they were", async () => {
  reset();
  shells.current = [
    grouped("pay", "card", 2, { hasPendingUserInput: true }),
    task("alone"),
    grouped("pay", "cart", 1),
    task("merged", done),
    // Merged, then settled: a group shows both.
    grouped("pay", "taxes", 3, done),
    grouped("pay", "refunds", 4, closed),
    // Settled and in no group: it stays out.
    task("old", closed),
  ];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  expect(listed(screen.container)).toEqual([
    "alone",
    "done-arthur",
    "group-pay",
    "cart",
    "card",
    "taxes",
    "refunds",
  ]);
  const heading = screen.getByTestId(headingId("pay"));
  await expect.element(heading.getByText("2 of 4", { exact: true })).toBeVisible();
  await expect.element(heading).toHaveAttribute("aria-expanded", "true");
  await expect.element(heading).toHaveAccessibleName("Group pay 2 of 4 threads done");
  await showDone(screen);
  expect(listed(screen.container).slice(0, 4)).toEqual([
    "alone",
    "merged",
    "done-arthur",
    "group-pay",
  ]);
});

it("shows a question and a failure on a folded group, those of a subagent too", async () => {
  reset();
  shells.current = [
    grouped("a", "fails", 1, { latestRun: failedRun }),
    grouped("a", "runs", 2, { runtime: { status: "running" } }),
    grouped("b", "asks", 3, { hasPendingUserInput: true }),
    subagent("fails-below", "asks", { latestRun: failedRun }),
    grouped("c", "works", 4, { runtime: { status: "running" } }),
  ];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  const dots = (group: string) =>
    [
      ...screen.container.querySelectorAll(`[data-testid=${headingId(group)}] [data-thread-dot]`),
    ].map((dot) => dot.getAttribute("data-thread-dot"));
  // Open, its threads say it themselves.
  expect(dots("a")).toEqual([]);
  for (const group of ["a", "b", "c"]) await screen.getByTestId(headingId(group)).click();
  expect(dots("a")).toEqual(["failed"]);
  expect(dots("b")).toEqual(["input", "failed"]);
  expect(dots("c")).toEqual([]);
  expect(listed(screen.container)).toEqual(["group-a", "group-b", "group-c"]);
});

it("folds a finished group and moves it to the bottom, unless the user opened it", async () => {
  reset();
  const last = (fields: object) => [
    grouped("first", "one", 1, closed),
    grouped("first", "two", 2, fields),
    grouped("second", "three", 3),
  ];
  shells.current = last({});
  const section = (
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>
  );
  await using before = await render(section);
  expect(listed(before.container)).toEqual(["group-first", "one", "two", "group-second", "three"]);
  await before.unmount();
  shells.current = last(done);
  await using after = await render(section);
  expect(listed(after.container)).toEqual(["group-second", "three", "group-first"]);
  await after.getByTestId(headingId("first")).click();
  expect(listed(after.container)).toEqual(["group-second", "three", "group-first", "one", "two"]);
});

it("keeps a group as the user left it after a reload", async () => {
  reset();
  shells.current = [grouped("open", "one", 1, done), grouped("folded", "two", 2)];
  const section = (
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>
  );
  await using before = await render(section);
  await before.getByTestId(headingId("open")).click();
  await before.getByTestId(headingId("folded")).click();
  const chosen = ["group-folded", "group-open", "one"];
  expect(listed(before.container)).toEqual(chosen);
  await before.unmount();
  // What a reload does: the state is gone, the saved one is read again.
  const saved = localStorage.getItem("yunoo:bot-list:v1")!;
  useBotListStore.setState({ openThreadGroups: {} });
  localStorage.setItem("yunoo:bot-list:v1", saved);
  await useBotListStore.persist.rehydrate();
  await using after = await render(section);
  expect(listed(after.container)).toEqual(chosen);
});

it("opens the menus of a group and of a thread by right click and from the keyboard", async () => {
  reset();
  props.threadActions.onContextMenu.mockClear();
  shells.current = [grouped("pay", "cart", 1), grouped("pay", "taxes", 2, closed)];
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  const { onContextMenu, onGroupContextMenu } = props.threadActions;
  const heading = screen.getByTestId(headingId("pay"));
  await heading.click({ button: "right" });
  expect(onGroupContextMenu).toHaveBeenCalledTimes(1);
  const [target, , source] = onGroupContextMenu.mock.calls[0]!;
  expect(target.group).toEqual({ id: "pay", name: "Group pay" });
  expect(target.bot).toEqual({ environmentId: ENV, id: arthur.id });
  expect(target.threads.map((thread: { id: string }) => thread.id)).toEqual(["cart", "taxes"]);
  expect(source).toBe("mouse");

  (heading.element() as HTMLElement).focus();
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  expect(onGroupContextMenu).toHaveBeenCalledTimes(2);
  expect(onGroupContextMenu.mock.calls[1]![2]).toBe("keyboard");
  await userEvent.keyboard("{Enter}");
  await expect.element(heading).toHaveAttribute("aria-expanded", "false");
  await userEvent.keyboard("{Enter}");

  (screen.getByTestId("sidebar-bot-thread-cart").element() as HTMLElement).focus();
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  expect(onContextMenu).toHaveBeenCalledTimes(1);
  expect(onContextMenu.mock.calls[0]![2]).toBe("keyboard");
});
