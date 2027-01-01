import { type ShownSpaces, shownSpaces } from "@yunoo/client-runtime/state/spaces";
import {
  type Bot,
  type BotGroupId,
  type BotId,
  type BotLayout,
  type EnvironmentId,
  SpaceId,
  type ThreadId,
} from "@yunoo/contracts";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";

const ENV = "primary" as EnvironmentId;
const DEV = "dev" as BotGroupId;
const bot = (id: string, name: string, role = ""): Bot => ({
  id: id as BotId,
  name,
  role,
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
});
const colette = bot("colette", "Colette", "Announcements");
const felix = { ...bot("felix", "Félix"), mainThreadId: "felix-main" as ThreadId };
const nour = bot("nour", "Nour");

const mocks = vi.hoisted(() => ({
  shells: [] as ReadonlyArray<object>,
  live: null as unknown,
  save: vi.fn(),
  menu: vi.fn(),
  update: vi.fn(),
  start: vi.fn(),
}));
vi.mock(import("~/state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: (() => mocks.update) as never,
}));
vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useSaveBotLayout: () => mocks.save,
  useBotMail: () => [],
  useCanCreateBot: () => true,
}));
vi.mock(import("~/hooks/useStartBotThread"), () => ({
  useStartBotThread: () => ({ start: mocks.start, ready: true }) as never,
}));
vi.mock(import("~/localApi"), async (importOriginal) => ({
  ...(await importOriginal()),
  readLocalApi: () => ({ contextMenu: { show: mocks.menu } }) as never,
}));
vi.mock(import("~/state/threads"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    environmentThreadShells: {
      ...actual.environmentThreadShells,
      threadShellAtom: () => mocks.live as never,
    },
  };
});
vi.mock(import("~/state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useQuietThreadShells: () => mocks.shells as never,
  useProjects: () =>
    [
      { id: "site", environmentId: ENV, title: "Pottery site", archivedAt: null },
      { id: "old", environmentId: ENV, title: "Old site", archivedAt: "2026-01-01" },
      { id: "far", environmentId: "other", title: "Elsewhere", archivedAt: null },
    ] as never,
}));

import { useBotListStore } from "~/botListStore";
import { appAtomRegistry, AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { SidebarProvider } from "../ui/sidebar";
import { BotBarList, type BotBarListProps } from "./BotBarList";

const thread = (id: string, botId: BotId, fields: object = {}, text: string | null = null) => ({
  id: id as ThreadId,
  environmentId: ENV,
  projectId: "site",
  title: id,
  createdAt: "2026-12-10T10:00:00.000Z",
  updatedAt: "2026-12-10T10:00:00.000Z",
  settledAt: null,
  archivedAt: null,
  deletedAt: null,
  hasActionableProposedPlan: false,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  interactionMode: "default",
  latestRun: null,
  lastVisitedAt: null,
  runtime: null,
  lineage: { parentThreadId: null, relationshipToParent: null },
  source: {
    botId,
    latestVisibleMessage:
      text === null
        ? null
        : {
            id: "message-latest",
            text,
            role: "assistant",
            updatedAt: DateTime.makeUnsafe("2026-12-10T10:00:00.000Z"),
          },
  },
  ...fields,
});

const LAYOUT: BotLayout = {
  ungrouped: [colette.id, felix.id],
  groups: [{ id: DEV, name: "Dev", botIds: [nour.id] }],
};
const SHOP = SpaceId.make("shop");
const SERVER = shownSpaces(null, "Pottery");
const inSpace = (server: ShownSpaces, id = server.defaultId) => ({
  server,
  space: { ...server.spaces.find((space) => space.id === id)!, environmentId: ENV, parts: [ENV] },
});
const barProps = (
  bots: ReadonlyArray<Bot> = [colette, felix, nour],
  layout = LAYOUT,
  list: { live?: boolean; away?: boolean } = {},
): BotBarListProps => ({
  bots: {
    entries: bots.map((entry) => ({ environmentId: ENV, bot: entry })),
    lists: [
      {
        environmentId: ENV,
        layout,
        whole: layout,
        ...inSpace(SERVER),
        live: true,
        away: false,
        ...list,
      },
    ],
    waiting: [],
    unanswered: [],
    notes: [],
    nobody: false,
  },
  pinned: [],
  threadActions: {} as never,
  selectedBotKey: null,
  routeThreadRef: null,
  jumpLabelByBotKey: null,
  onOpenBot: vi.fn(),
  onOpenThread: vi.fn(),
});
const bar = (props: BotBarListProps, open = true) => (
  <SidebarProvider defaultOpen={open}>
    <SharedTooltipProvider>
      <div style={{ width: open ? 272 : 72 }}>
        <BotBarList {...props} />
      </div>
    </SharedTooltipProvider>
  </SidebarProvider>
);

/** A bar with these threads, cleared of the test before. */
const setUp = (shells: ReadonlyArray<object> = [], collapsedGroups: ReadonlyArray<string> = []) => {
  vi.clearAllMocks();
  mocks.shells = shells;
  useBotListStore.setState({ collapsedGroups });
};

it("shows one row per bot: its state, its name and what it said last, or its role", async () => {
  setUp([thread("ask", felix.id, { hasPendingUserInput: true }, "Which price\n for the class?")]);
  await using screen = await render(bar(barProps()));
  await expect
    .element(screen.getByTestId("bot-bar-felix"))
    .toMatchTextContent(/Your turn · Which price for the class\?/);
  await expect.element(screen.getByTestId("bot-bar-colette")).toMatchTextContent(/Announcements/);
  await expect.element(screen.getByRole("img", { name: "1 waiting for you" })).toBeVisible();
  // Its threads are tabs above the conversation, not rows.
  expect(screen.container.querySelectorAll("li")).toHaveLength(3);
});

it("follows a running thread's last message and time, which the list it reads holds back", async () => {
  const run = { runtime: { status: "running", activeRunId: "run" } };
  const held = thread("site", felix.id, run, "On it");
  const live = Atom.make<object>(held);
  setUp([held]);
  mocks.live = live;
  await using screen = await render(
    <AppAtomRegistryProvider>{bar(barProps())}</AppAtomRegistryProvider>,
  );
  const row = screen.getByTestId("bot-bar-felix");
  await expect.element(row).toMatchTextContent(/Working · On it/);
  const time = row.element().querySelector(".tabular-nums")?.textContent;
  await act(() => {
    const at = "2026-12-12T12:00:00.000Z";
    const said = thread("site", felix.id, run, "The page is up");
    const latestVisibleMessage = {
      ...said.source.latestVisibleMessage!,
      updatedAt: DateTime.makeUnsafe(at),
    };
    const source = { ...said.source, latestVisibleMessage };
    appAtomRegistry.set(live, { ...said, source, updatedAt: at });
  });
  await expect.element(row).toMatchTextContent(/Working · The page is up/);
  expect(row.element().querySelector(".tabular-nums")?.textContent).not.toBe(time);
});

it("opens the bot, and marks the one whose thread is open", async () => {
  setUp([thread("site", felix.id)]);
  const props = barProps();
  await using screen = await render(
    bar({ ...props, routeThreadRef: { environmentId: ENV, threadId: "site" as ThreadId } }),
  );
  await expect.element(screen.getByTestId("bot-bar-felix")).toHaveAttribute("aria-current", "page");
  await userEvent.click(screen.getByTestId("bot-bar-nour"));
  expect(props.onOpenBot).toHaveBeenCalledWith(ENV, nour.id);
});

it("says a thread finished until it is opened", async () => {
  setUp();
  const latestRun = {
    status: "completed",
    startedAt: "2026-12-10T10:00:00.000Z",
    completedAt: "2026-12-10T10:05:00.000Z",
  };
  mocks.shells = [
    thread("new", felix.id, { latestRun, lastVisitedAt: "2026-12-10T09:00:00.000Z" }),
    thread("seen", nour.id, { latestRun, lastVisitedAt: "2026-12-10T11:00:00.000Z" }),
  ];
  await using screen = await render(bar(barProps()));
  await expect.element(screen.getByTestId("bot-bar-felix")).toMatchTextContent(/Unread/);
  await expect.element(screen.getByTestId("bot-bar-nour")).not.toMatchTextContent(/Unread/);
});

it("offers every action of a bot by keyboard, and applies the one chosen", async () => {
  setUp();
  mocks.menu.mockResolvedValueOnce("project:site");
  await using screen = await render(bar(barProps()));
  screen.getByTestId("bot-bar-felix").element().focus();
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  await vi.waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith({
      environmentId: ENV,
      input: { id: felix.id, addProjects: ["site"] },
    }),
  );
  const [items, , source] = mocks.menu.mock.calls[0]!;
  expect(source).toBe("keyboard");
  expect(items.map((item: { label: string }) => item.label)).toEqual([
    "Félix's page",
    "New chat with Félix",
    "Projects",
    "Move to group",
    "Bot settings",
  ]);
  expect(items[2].children.map((item: { label: string }) => item.label)).toEqual(["Pottery site"]);

  mocks.menu.mockResolvedValueOnce("new-thread");
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  await vi.waitFor(() =>
    expect(mocks.start).toHaveBeenCalledWith({ environmentId: ENV, bot: felix }),
  );

  mocks.menu.mockResolvedValueOnce("group:dev");
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  await vi.waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith(ENV, {
      ungrouped: [colette.id],
      groups: [{ id: DEV, name: "Dev", botIds: [nour.id, felix.id] }],
    }),
  );
});

it("walks the rows with the arrows and moves a bot with Alt", async () => {
  setUp();
  await using screen = await render(bar(barProps()));
  screen.getByTestId("bot-bar-colette").element().focus();
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(screen.getByTestId("bot-bar-felix")).toHaveFocus();
  await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
  expect(mocks.save).toHaveBeenCalledWith(ENV, {
    ungrouped: [colette.id],
    groups: [{ id: DEV, name: "Dev", botIds: [felix.id, nour.id] }],
  });
  await expect.element(screen.getByText("Félix: 1 of 2 in Dev")).toBeInTheDocument();
});

it("changes nothing of a layout the server has not sent, nor of a machine that is away", async () => {
  setUp();
  mocks.menu.mockResolvedValue(null);
  await using screen = await render(bar(barProps(undefined, undefined, { live: false })));
  screen.getByTestId("bot-bar-felix").element().focus();
  await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}{Shift>}{F10}{/Shift}");
  expect(mocks.save).not.toHaveBeenCalled();
  const labels = mocks.menu.mock.calls[0]![0].map((item: { label: string }) => item.label);
  expect(labels).toEqual(["Félix's page", "New chat with Félix", "Bot settings"]);
  await screen.rerender(bar(barProps(undefined, undefined, { live: false, away: true })));
  await expect.element(screen.getByTestId("bot-bar-felix")).toBeDisabled();
});

it("titles each space under All, and saves the order of one without losing the other's", async () => {
  setUp();
  const at = { createdAt: "2026-12-10T00:00:00.000Z", updatedAt: "2026-12-10T00:00:00.000Z" };
  const server = shownSpaces(
    {
      spaces: [
        {
          id: SpaceId.make("home"),
          name: null,
          color: "#c8643c",
          icon: null,
          isDefault: true,
          ...at,
        },
        { id: SHOP, name: "Bookshop", color: "#3f6f8f", icon: "book", isDefault: false, ...at },
      ],
      bots: [{ botId: nour.id, spaceId: SHOP }],
    },
    "Pottery",
  );
  const whole = { ungrouped: [colette.id, felix.id, nour.id], groups: [] };
  const props = barProps();
  const [list] = props.bots.lists;
  const lists = [
    {
      ...list!,
      ...inSpace(server),
      whole,
      layout: { ungrouped: [colette.id, felix.id], groups: [] },
    },
    {
      ...list!,
      ...inSpace(server, SHOP),
      whole,
      layout: { ungrouped: [nour.id], groups: [] },
    },
  ];
  await using screen = await render(bar({ ...props, bots: { ...props.bots, lists } }));
  await expect.element(screen.getByRole("heading", { name: "Pottery" })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Bookshop" })).toBeVisible();
  screen.getByTestId("bot-bar-felix").element().focus();
  await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
  expect(mocks.save).toHaveBeenCalledWith(ENV, {
    // Nour, of the other space, still comes after Félix.
    ungrouped: [felix.id, nour.id, colette.id],
    groups: [],
  });
});

it("titles a space of two servers once, over the bots of both", async () => {
  setUp();
  const VPS = "vps" as EnvironmentId;
  const at = { createdAt: "2026-12-10T00:00:00.000Z", updatedAt: "2026-12-10T00:00:00.000Z" };
  const server = shownSpaces(
    {
      spaces: [
        {
          id: SpaceId.make("home"),
          name: null,
          color: "#c8643c",
          icon: null,
          isDefault: true,
          ...at,
        },
        { id: SHOP, name: "Bookshop", color: "#3f6f8f", icon: "book", isDefault: false, ...at },
      ],
      bots: [],
    },
    "Pottery",
  );
  const props = barProps();
  const [list] = props.bots.lists;
  const home = { ...list!, ...inSpace(server), layout: { ungrouped: [colette.id], groups: [] } };
  const shop = inSpace(server, SHOP);
  const shared = { ...shop, space: { ...shop.space, parts: [ENV, VPS] } };
  const lists = [
    home,
    { ...list!, ...shared, layout: { ungrouped: [felix.id], groups: [] } },
    { ...list!, ...shared, environmentId: VPS, layout: { ungrouped: [nour.id], groups: [] } },
  ];
  const entries = [
    { environmentId: ENV, bot: colette },
    { environmentId: ENV, bot: felix },
    { environmentId: VPS, bot: nour },
  ];
  await using screen = await render(bar({ ...props, bots: { ...props.bots, entries, lists } }));
  await expect.element(screen.getByTestId("bot-bar-felix")).toBeVisible();
  await expect.element(screen.getByTestId("bot-bar-nour")).toBeVisible();
  expect(screen.getByRole("heading").all()).toHaveLength(2);
  await expect.element(screen.getByRole("heading", { name: "Bookshop" })).toBeVisible();
});

it("folds a group and keeps it folded", async () => {
  setUp();
  await using screen = await render(bar(barProps()));
  await userEvent.click(screen.getByRole("button", { name: "Dev" }));
  await expect.element(screen.getByTestId("bot-bar-nour")).not.toBeInTheDocument();
  expect(useBotListStore.getState().collapsedGroups).toEqual([`${ENV}\u0000${DEV}`]);
});

it("keeps the faces and their names when the bar is folded", async () => {
  // A small window has no folded bar.
  await page.viewport(1280, 800);
  setUp(
    [thread("ask", felix.id, { hasPendingUserInput: true }, "Which price?")],
    [`${ENV}\u0000${DEV}`],
  );
  await using screen = await render(bar(barProps(), false));
  await expect.element(screen.getByRole("button", { name: /Félix/ })).toBeVisible();
  await expect.element(screen.getByRole("img", { name: "1 waiting for you" })).toBeVisible();
  await expect.element(screen.getByTestId("bot-bar-nour")).toBeVisible();
  await expect.element(screen.getByTestId("bot-bar-felix")).not.toMatchTextContent(/Which price\?/);
  await userEvent.hover(screen.getByTestId("bot-bar-felix"));
  await expect.element(screen.getByTestId("bot-bar-felix")).toHaveAccessibleName(/Félix/);
});

it("moves neither the list nor the scroll when one of 60 bots gets a message", async () => {
  setUp();
  const many = Array.from({ length: 60 }, (_, index) => bot(`bot-${index}`, `Bot ${index}`));
  const props = barProps(many, { ungrouped: many.map((entry) => entry.id), groups: [] });
  const quiet = many.map((entry) => thread(`t-${entry.id}`, entry.id, {}, "Ready."));
  mocks.shells = quiet;
  // News comes with a new list, as from the server.
  const view = () => (
    <div data-testid="scroller" style={{ height: 400, overflowY: "auto" }}>
      {bar({ ...props, bots: { ...props.bots, lists: [...props.bots.lists] } })}
    </div>
  );
  await using screen = await render(view());
  const scroller = screen.getByTestId("scroller").element();
  await act(() => {
    scroller.scrollTop = 1200;
  });
  const places = () =>
    many.map((entry) =>
      Math.round(screen.getByTestId(`bot-bar-${entry.id}`).element().getBoundingClientRect().top),
    );
  await vi.waitFor(() => expect(scroller.scrollTop).toBe(1200));
  const before = places();
  mocks.shells = quiet.map((shell, index) =>
    index === 3
      ? thread(
          "t-bot-3",
          many[3]!.id,
          { hasPendingUserInput: true },
          "A much longer question? ".repeat(20),
        )
      : shell,
  );
  await screen.rerender(view());
  await expect.element(screen.getByTestId("bot-bar-bot-3")).toMatchTextContent(/Your turn/);
  expect(places()).toEqual(before);
  expect(scroller.scrollTop).toBe(1200);
});
