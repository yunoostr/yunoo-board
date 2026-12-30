import { derivePhysicalProjectKey } from "@yunoo/client-runtime/state/project-grouping";
import type { EnvironmentServerConfig } from "@yunoo/client-runtime/connection";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import {
  BotId,
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";

vi.mock("~/state/entities", { spy: true });
vi.mock("~/hooks/useHandleNewThread", { spy: true });
vi.mock(import("~/state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@yunoo/shared/keybindings");
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+1", command: "thread.jump.1" },
  ]);
  return { ...(await original()), primaryServerKeybindingsAtom: Atom.make(keybindings) };
});
vi.mock(import("~/commandPaletteBus"), async (original) => ({
  ...(await original()),
  openCommandPalette: vi.fn(),
  isCommandPaletteOpen: () => false,
}));
const actions = vi.hoisted(() => ({
  settle: vi.fn(async (_ref: { readonly threadId: string }) => ({ _tag: "Success" })),
  snooze: vi.fn(async (_ref: { readonly threadId: string }) => ({ _tag: "Success" })),
}));
vi.mock(import("~/hooks/useThreadActions"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useThreadActions: (() => ({
      ...actual.useThreadActions(),
      settleThread: actions.settle,
      snoozeThread: actions.snooze,
    })) as never,
  };
});
const LOCAL = EnvironmentId.make("local");
const arthur = {
  id: BotId.make("arthur"),
  name: "Arthur",
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [ProjectId.make("web")],
  updatedAt: "2026-01-01T00:00:00.000Z",
};
vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useSidebarBots: () =>
    ({
      entries: [{ environmentId: LOCAL, bot: arthur }],
      lists: [
        {
          environmentId: LOCAL,
          live: true,
          away: false,
          layout: { ungrouped: [arthur.id], groups: [] },
        },
      ],
      waiting: [],
      unanswered: [],
      notes: [],
      nobody: false,
    }) as never,
  useBotMail: () => [],
}));
// The server of these bots, whose spaces have not come yet.
vi.mock(import("~/state/spaces"), async (original) => {
  const { spaceView } = await import("@yunoo/client-runtime/state/open-space");
  const { shownSpaces } = await import("@yunoo/client-runtime/state/spaces");
  return {
    ...(await original()),
    useSpaceView: () => spaceView(new Map([[LOCAL, shownSpaces(null, "Local")]]), null),
  };
});

import { openCommandPalette } from "~/commandPaletteBus";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import {
  __setClientSettingsForTests,
  getClientSettings,
  updateClientSettings,
} from "~/hooks/useSettings";
import { LAST_USED_PROJECT_STORAGE_KEY, useHandleNewThread } from "~/hooks/useHandleNewThread";
import {
  readProjects,
  useProjects,
  useQuietThreadShells,
  useServerConfigs,
  useVisibleThreadShells,
} from "~/state/entities";
import { makeThreadFixture } from "~/test-fixtures";
import type { Project } from "~/types";
import { useUiStateStore } from "~/uiStateStore";
import { SidebarProvider } from "../ui/sidebar";
import { BotBar } from "./BotBar";

const project = (id: string): Project => ({
  id: ProjectId.make(id),
  environmentId: LOCAL,
  title: id,
  workspaceRoot: `/projects/${id}`,
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  scripts: [],
});
const web = project("web");
const shop = project("shop");
const thread = (
  projectId: ProjectId,
  title: string,
  fields: Partial<EnvironmentThreadShell> = {},
  botId?: BotId,
) => {
  const shell = makeThreadFixture({
    environmentId: LOCAL,
    id: ThreadId.make(title),
    projectId,
    title,
  }) as EnvironmentThreadShell;
  return {
    ...shell,
    ...(botId === undefined ? {} : { source: { ...shell.source, botId } }),
    ...fields,
  } as EnvironmentThreadShell;
};

/** The new design in one mode, with these threads; everything is put back at the end. */
const setUp = (sidebarMode: "bots" | "threads", threads: ReadonlyArray<EnvironmentThreadShell>) => {
  const stack = new DisposableStack();
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  stack.defer(() => useUiStateStore.setState({ sidebarProjectScopeKeys: [] }));
  stack.defer(() => localStorage.clear());
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, newDesignEnabled: true, sidebarMode });
  const handleNewThread = vi.fn().mockResolvedValue(null);
  vi.mocked(useProjects).mockReturnValue([web, shop]);
  vi.mocked(readProjects).mockReturnValue([web, shop]);
  vi.mocked(useQuietThreadShells).mockReturnValue(threads);
  vi.mocked(useVisibleThreadShells).mockReturnValue(threads);
  // Known, so its threads can be settled.
  vi.mocked(useServerConfigs).mockReturnValue(
    new Map([[LOCAL, { environment: { capabilities: {} } } as unknown as EnvironmentServerConfig]]),
  );
  vi.mocked(useHandleNewThread).mockReturnValue({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: { environmentId: LOCAL, projectId: web.id },
    defaultProjectFallbackReady: true,
    handleNewThread,
    routeDraftId: null,
    routeThreadRef: null,
  });
  return { handleNewThread, [Symbol.dispose]: () => stack.dispose() };
};
const bar = (
  <SidebarProvider>
    <BotBar />
  </SidebarProvider>
);
/** What the bar reads from top to bottom, each word of `texts` where it stands. */
const orderOf = (container: Element, texts: ReadonlyArray<string>) => {
  const whole = container.textContent;
  return texts.toSorted((a, b) => whole.indexOf(a) - whole.indexOf(b));
};

// regression: the new bar has neither the project picker nor the search field, but obeyed both
it("ignores the project left in the current design, in both modes, and keeps it there", async () => {
  using setup = setUp("threads", [
    thread(web.id, "Web pinned", { pinnedAt: "2026-01-01T00:00:00.000Z" }),
    thread(web.id, "Web work"),
    thread(shop.id, "Shop work"),
  ]);
  const scope = [derivePhysicalProjectKey(shop)];
  useUiStateStore.setState({ sidebarProjectScopeKeys: scope });
  await using screen = await render(bar);
  await expect.element(screen.getByText("Shop work").first()).toBeInTheDocument();
  await expect.element(screen.getByText("Web work").first()).toBeInTheDocument();
  await expect.element(screen.getByRole("combobox")).not.toBeInTheDocument();
  await expect.element(screen.getByTestId("sidebar-mode-switch")).not.toBeInTheDocument();
  await expect.element(screen.getByTestId("bot-bar-arthur")).not.toBeInTheDocument();

  // The choice made in Settings changes the bar at once.
  await act(() => updateClientSettings({ sidebarMode: "bots" }));
  await expect.element(screen.getByTestId("bot-bar-arthur")).toBeInTheDocument();
  await expect.element(screen.getByTestId("threads-bar-parked")).not.toBeInTheDocument();
  await expect.element(screen.getByTestId("bot-bar-pinned")).toMatchTextContent(/Web pinned/);
  const loose = screen.getByTestId("sidebar-loose-threads");
  await loose.click();
  await expect.element(screen.getByText("Web work").first()).toBeInTheDocument();
  await expect.element(screen.getByText("Shop work").first()).toBeInTheDocument();
  const { router } = screen;
  if (router === undefined) throw new Error("The test needs its router.");
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  using navigate = vi.spyOn(router, "navigate").mockResolvedValue(undefined);
  await userEvent.keyboard("{Control>}1{/Control}");
  await vi.waitFor(() =>
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ params: { environmentId: LOCAL, botId: arthur.id } }),
    ),
  );
  // A new thread starts on the last project used, without asking which: its page can change it.
  localStorage.setItem(LAST_USED_PROJECT_STORAGE_KEY, JSON.stringify(`${LOCAL}:${shop.id}`));
  await screen.getByRole("button", { name: "New thread", exact: true }).click();
  await vi.waitFor(() =>
    expect(setup.handleNewThread).toHaveBeenCalledWith({
      environmentId: LOCAL,
      projectId: shop.id,
    }),
  );
  expect(openCommandPalette).not.toHaveBeenCalled();
  expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual(scope);
});

// regression: a draft started with a bot was listed under "Threads without a bot", without its name
it("puts a draft written to a bot under the bots, with its name, and leaves the others folded", async () => {
  using _ = setUp("bots", [thread(web.id, "Web work")]);
  using drafts = new DisposableStack();
  const store = useComposerDraftStore.getState();
  drafts.defer(() => useComposerDraftStore.setState(store, true));
  for (const [id, prompt, botId] of [
    ["to-arthur", "Glaze the bowls", arthur.id],
    ["to-nobody", "Sweep the workshop", null],
  ] as const) {
    const draftId = DraftId.make(id);
    store.setProjectDraftThreadId({ environmentId: LOCAL, projectId: web.id }, draftId, {
      threadId: ThreadId.make(`${id}-thread`),
    });
    store.setDraftThreadContext(draftId, { botId });
    store.setPrompt(draftId, prompt);
  }
  await using screen = await render(bar);
  const row = screen.getByTestId("sidebar-draft-row");
  await expect.element(row).toHaveAccessibleName("Glaze the bowls, Unsent draft, Arthur, web");
  await expect.element(row).toMatchTextContent(/Arthur/);
  const loose = screen.getByTestId("sidebar-loose-threads");
  await expect.element(loose).toHaveAttribute("aria-expanded", "false");
  await loose.click();
  await expect.element(screen.getByText("Sweep the workshop")).toBeInTheDocument();
  const texts = ["Glaze the bowls", "Threads without a bot", "Sweep the workshop"];
  expect(orderOf(screen.container, texts)).toEqual(texts);
});

it("lists every thread under its project, with its group, whether a bot works on it or not", async () => {
  const group = { id: "launch", name: "Launch" };
  using _ = setUp("threads", [
    thread(shop.id, "Shop work"),
    thread(web.id, "Web alone"),
    thread(web.id, "Web grouped", { group }),
    thread(web.id, "Web of Arthur", {}, arthur.id),
    thread(web.id, "Web pinned", { pinnedAt: "2026-01-01T00:00:00.000Z" }),
    thread(web.id, "Web settled", {
      settledOverride: "settled",
      settledAt: "2026-01-02T00:00:00.000Z",
    }),
  ]);
  await using screen = await render(bar);
  await expect.element(screen.getByTestId("threads-bar-pinned")).toBeVisible();
  for (const title of ["Web pinned", "Web alone", "Web grouped", "Web of Arthur", "Shop work"]) {
    await expect.element(screen.getByText(title, { exact: true }).first()).toBeInTheDocument();
  }
  const list = screen.container;
  expect(orderOf(list, ["Launch", "Web grouped", "Pinned", "Web pinned"])).toEqual([
    "Pinned",
    "Web pinned",
    "Launch",
    "Web grouped",
  ]);
  await screen
    .getByRole("button", { name: /Launch/ })
    .first()
    .click();
  await expect.element(screen.getByText("Web grouped", { exact: true })).not.toBeInTheDocument();
  await expect.element(screen.getByText("Web alone", { exact: true }).first()).toBeInTheDocument();

  await expect.element(screen.getByText("Web settled", { exact: true })).not.toBeInTheDocument();
  const parked = screen.getByTestId("threads-bar-parked");
  await expect.element(parked).toHaveAttribute("aria-expanded", "false");
  await parked.click();
  await expect.element(parked).toHaveAttribute("aria-expanded", "true");
  await expect.element(screen.getByText("Web settled", { exact: true }).first()).toBeVisible();
  await parked.click();
  await expect.element(screen.getByText("Web settled", { exact: true })).not.toBeInTheDocument();
});

// regression: the menu acted on the rows under the heading only, and left the others open
it("counts and settles a group's whole active work, folded behind its project or in another one", async () => {
  const group = { id: "launch", name: "Launch" };
  const webTitles = Array.from({ length: 10 }, (_, index) => `Web ${index}`);
  using _ = setUp("threads", [
    ...webTitles.map((title) => thread(web.id, title, { group })),
    thread(shop.id, "Shop grouped", { group }),
    thread(shop.id, "Shop alone"),
    thread(web.id, "Web settled", {
      group,
      settledOverride: "settled",
      settledAt: "2026-01-02T00:00:00.000Z",
    }),
  ]);
  const whole = [...webTitles, "Shop grouped"].toSorted();
  const targets = (action: typeof actions.settle) =>
    action.mock.calls.map(([ref]) => String(ref.threadId)).toSorted();
  await using screen = await render(bar);
  const shown = webTitles.filter((title) => screen.container.textContent.includes(title));
  expect(shown).toHaveLength(6);
  // One heading in each project, each for the whole group.
  const headings = screen.getByRole("button", { name: /^Launch/ });
  await expect.element(headings.nth(0)).toMatchTextContent(/11$/);
  await expect.element(headings.nth(1)).toMatchTextContent(/11$/);

  const menu = screen.getByRole("button", { name: "Group actions for Launch" });
  actions.settle.mockClear();
  await menu.nth(0).click();
  await screen.getByRole("menuitem", { name: "Settle group" }).click();
  await vi.waitFor(() => expect(targets(actions.settle)).toEqual(whole));

  actions.snooze.mockClear();
  await menu.nth(1).click();
  await screen.getByRole("menuitem", { name: "Snooze group" }).click();
  await screen.getByRole("menuitem", { name: /Tomorrow/ }).click();
  await vi.waitFor(() => expect(targets(actions.snooze)).toEqual(whole));
});
