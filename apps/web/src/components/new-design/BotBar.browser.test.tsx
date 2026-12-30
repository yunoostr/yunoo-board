import { derivePhysicalProjectKey } from "@yunoo/client-runtime/state/project-grouping";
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
  const view = spaceView(new Map([[LOCAL, shownSpaces(null, "Local")]]), null);
  return { ...(await original()), useSpaceView: () => view };
});

import { openCommandPalette } from "~/commandPaletteBus";
import {
  __setClientSettingsForTests,
  getClientSettings,
  updateClientSettings,
} from "~/hooks/useSettings";
import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { useProjects, useQuietThreadShells, useVisibleThreadShells } from "~/state/entities";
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
const thread = (projectId: ProjectId, title: string, pinnedAt: string | null = null) =>
  ({
    ...makeThreadFixture({
      environmentId: LOCAL,
      id: ThreadId.make(title),
      projectId,
      title,
    }),
    pinnedAt,
  }) as EnvironmentThreadShell;

// regression: the new bar has neither the project picker nor the search field, but obeyed both
it("ignores the project and the search left in the threads mode, and keeps them there", async () => {
  using stack = new DisposableStack();
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  stack.defer(() => useUiStateStore.setState({ sidebarProjectScopeKeys: [] }));
  stack.defer(() => localStorage.removeItem("yunoo:sidebar:loose-threads-expanded"));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    newDesignEnabled: true,
    sidebarMode: "threads",
  });
  const web = project("web");
  const shop = project("shop");
  const threads = [
    thread(web.id, "Web pinned", "2026-01-01T00:00:00.000Z"),
    thread(web.id, "Web work"),
    thread(shop.id, "Shop work"),
  ];
  const handleNewThread = vi.fn().mockResolvedValue(null);
  vi.mocked(useProjects).mockReturnValue([web, shop]);
  vi.mocked(useQuietThreadShells).mockReturnValue(threads);
  vi.mocked(useVisibleThreadShells).mockReturnValue(threads);
  vi.mocked(useHandleNewThread).mockReturnValue({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: { environmentId: LOCAL, projectId: web.id },
    defaultProjectFallbackReady: true,
    handleNewThread,
    routeDraftId: null,
    routeThreadRef: null,
  });
  useUiStateStore.setState({ sidebarProjectScopeKeys: [derivePhysicalProjectKey(shop)] });
  await using screen = await render(
    <SidebarProvider>
      <BotBar />
    </SidebarProvider>,
  );
  await expect.element(screen.getByText("Shop work").first()).toBeInTheDocument();
  await expect.element(screen.getByText("Web work")).not.toBeInTheDocument();
  const search = screen.getByRole("combobox", { name: "Search threads" });
  await userEvent.fill(search, "nothing like it");
  await expect.element(screen.getByText("Shop work")).not.toBeInTheDocument();

  await screen.getByTestId("sidebar-mode-switch").getByRole("button", { name: "Bots" }).click();
  await expect.element(screen.getByTestId("bot-bar-arthur")).toBeInTheDocument();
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
  // With no project chosen and two to pick from, a new thread asks which.
  await screen.getByRole("button", { name: "New thread", exact: true }).click();
  expect(handleNewThread).not.toHaveBeenCalled();
  expect(openCommandPalette).toHaveBeenCalledWith({ open: "new-thread-in" });

  await act(() => updateClientSettings({ sidebarMode: "threads" }));
  await expect.element(search).toHaveValue("nothing like it");
});
