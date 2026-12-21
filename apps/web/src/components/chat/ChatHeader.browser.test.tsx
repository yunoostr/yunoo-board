import { type Bot, type BotId, EnvironmentId, ThreadId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

const persisted = vi.hoisted(() => ({ title: "" }));
const openMenu = vi.hoisted(() => vi.fn());
vi.mock(import("../../state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: () => true,
  readEnvironmentScope: () => true,
}));
vi.mock(import("../../state/use-orchestration-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useOrchestrationCommand: (() =>
    async ({ input }: { input: { title: string } }) => {
      persisted.title = input.title;
      return { _tag: "Success" };
    }) as never,
}));
const hugo = {
  id: "hugo" as BotId,
  name: "Hugo",
  role: "Team lead",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
} satisfies Bot;
const shells = vi.hoisted(() => ({
  list: [] as ReadonlyArray<object>,
  botsLoaded: true,
  status: "live",
}));
vi.mock(import("../../state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useBotsOf: (environmentId: EnvironmentId | null) => ({
    environmentId,
    // A copy on every call, as a refetched list gives: the tab must not follow object identity.
    bots: environmentId === null || !shells.botsLoaded ? [] : [{ ...hugo }],
    loaded: environmentId !== null && shells.botsLoaded,
  }),
}));
vi.mock(import("../../state/shell"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentShellStatus: (() => shells.status) as never,
}));
vi.mock(import("../../state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useVisibleThreadShells: (() => shells.list) as never,
}));
vi.mock(import("~/hooks/useThreadActionMenu"), () => ({
  useThreadActionMenu: () => ({ openMenu, closeMenu: () => {}, readMenu: () => null }),
}));

import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { render } from "../../../test/render";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { ChatHeader } from "./ChatHeader";
import { useDraftBotId } from "./ComposerBotPicker";

function header(
  title: string,
  threadBotId: BotId | null = null,
  options: { autoOpenBotTab?: boolean; isServerThread?: boolean } = {},
) {
  return (
    <>
      <ChatHeader
        threadBotId={threadBotId}
        autoOpenBotTab={options.autoOpenBotTab ?? true}
        activeThreadEnvironmentId={EnvironmentId.make("environment")}
        activeThreadId={ThreadId.make("thread")}
        activeThreadTitle={title}
        isServerThread={options.isServerThread ?? true}
        activeProject={null}
        parentThreadLink={null}
        onOpenThread={() => {}}
        rightPanelOpen={false}
        onNewThreadInProject={() => {}}
      />
      <div tabIndex={0}>Outside rename</div>
    </>
  );
}

it.each(["blur", "Enter"] as const)(
  "preserves a concurrent title update when an untouched rename ends with %s",
  async (finish) => {
    persisted.title = "New thread";
    await using screen = await render(header(persisted.title));
    await screen.getByRole("button", { name: "Thread actions for New thread" }).dblClick();
    const input = screen.getByRole("textbox", { name: "Thread title" });
    await expect.element(input).toHaveValue("New thread");

    persisted.title = "Fix login redirect";
    await screen.rerender(header(persisted.title));
    openMenu.mockClear();
    const outside = screen.getByText("Outside rename");
    if (finish === "Enter") await userEvent.keyboard("{Enter}");
    else await outside.click();

    await expect.element(input).not.toBeInTheDocument();
    await expect
      .element(
        finish === "Enter"
          ? screen.getByRole("button", { name: "Thread actions for Fix login redirect" })
          : outside,
      )
      .toHaveFocus();
    expect(openMenu).not.toHaveBeenCalled();
    expect(persisted.title).toBe("Fix login redirect");

    await screen.rerender(header(persisted.title));
    await screen.getByRole("button", { name: "Thread actions for Fix login redirect" }).dblClick();
    await screen.getByRole("textbox", { name: "Thread title" }).fill("My edited title");
    persisted.title = "Another concurrent title";
    await screen.rerender(header(persisted.title));
    await userEvent.keyboard("{Enter}");
    await expect
      .element(screen.getByRole("textbox", { name: "Thread title" }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Thread actions for Another concurrent title" }))
      .toHaveFocus();
    expect(persisted.title).toBe("My edited title");
  },
);

it("shows the bot and its Settings on the bot's chat only", async () => {
  const chat = (id: string, createdAt: string) => ({
    id,
    environmentId: "environment",
    archivedAt: null,
    deletedAt: null,
    createdAt,
    latestUserMessageAt: null,
    lineage: {},
    source: { botId: hugo.id, creationSource: "web" },
  });
  shells.list = [
    chat("thread", "2026-12-12T00:00:00.000Z"),
    chat("older", "2026-12-11T00:00:00.000Z"),
  ];
  await using screen = await render(header("Fix the year tab", hugo.id));
  await expect.element(screen.getByRole("link", { name: "Bots" })).toHaveAttribute("href", "/bots");
  await expect
    .element(screen.getByRole("button", { name: "Thread actions for Fix the year tab" }))
    .toHaveTextContent("Hugo");
  await screen.getByRole("button", { name: "Settings" }).click();
  expect(screen.router?.state.location.pathname).toBe("/bots/environment/hugo/profile");

  shells.list = [
    chat("thread", "2026-12-10T00:00:00.000Z"),
    chat("newer", "2026-12-11T00:00:00.000Z"),
  ];
  await screen.rerender(header("Fix the year tab", hugo.id));
  await expect.element(screen.getByRole("link", { name: "Bots" })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Settings" })).not.toBeInTheDocument();
});

const panel = () =>
  selectThreadRightPanelState(
    useRightPanelStore.getState().byThreadKey,
    scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make("thread")),
  );
const chatAt = (id: string, createdAt: string) => ({
  id,
  environmentId: "environment",
  archivedAt: null,
  deletedAt: null,
  createdAt,
  lineage: {},
  source: { botId: hugo.id, creationSource: "web" },
});
const resetPanel = () => {
  shells.botsLoaded = true;
  shells.status = "live";
  useRightPanelStore.setState({ byThreadKey: {} });
};

it("puts the bot's tab first without opening the panel when it may not open by itself", async () => {
  resetPanel();
  shells.list = [chatAt("thread", "2026-12-12T00:00:00.000Z")];
  await using screen = await render(header("Year tab", hugo.id, { autoOpenBotTab: false }));
  await vi.waitFor(() => expect(panel().surfaces.map((surface) => surface.id)).toEqual(["bot"]));
  expect(panel().isOpen).toBe(false);
  await screen.unmount();

  resetPanel();
  await using wide = await render(header("Year tab", hugo.id));
  await vi.waitFor(() => expect(panel()).toMatchObject({ isOpen: true, activeSurfaceId: "bot" }));
  void wide;
});

it("keeps a closed bot tab closed while the chat stays open", async () => {
  resetPanel();
  shells.list = [chatAt("thread", "2026-12-12T00:00:00.000Z")];
  await using screen = await render(header("Year tab", hugo.id));
  await vi.waitFor(() => expect(panel().surfaces).toHaveLength(1));
  useRightPanelStore
    .getState()
    .closeSurface(
      scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make("thread")),
      "bot",
    );
  // A rerender brings a new bot object and another open rule, as a refetch and a resize do.
  await screen.rerender(header("Year tab", hugo.id, { autoOpenBotTab: false }));
  await screen.rerender(header("Year tab renamed", hugo.id));
  expect(panel().surfaces).toEqual([]);
});

it("shows the bot's tab on the draft of a bot without a chat, and drops it once the thread is not the chat", async () => {
  resetPanel();
  shells.list = [];
  await using draft = await render(header("New thread", hugo.id, { isServerThread: false }));
  await vi.waitFor(() => expect(panel().surfaces.map((surface) => surface.id)).toEqual(["bot"]));
  await draft.unmount();

  shells.list = [chatAt("thread", "2026-12-12T00:00:00.000Z")];
  await using chat = await render(header("Year tab", hugo.id));
  shells.list = [
    chatAt("thread", "2026-12-12T00:00:00.000Z"),
    chatAt("newer", "2026-12-13T00:00:00.000Z"),
  ];
  await chat.rerender(header("Year tab", hugo.id));
  await vi.waitFor(() => expect(panel().surfaces).toEqual([]));
});

it("leaves the bot's tab alone until the bots and the threads have arrived", async () => {
  resetPanel();
  shells.list = [chatAt("thread", "2026-12-12T00:00:00.000Z")];
  const ref = scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make("thread"));
  // The panel as a reload restores it: open on the bot's tab.
  useRightPanelStore.getState().syncBotTab(ref, hugo, true);
  const restored = panel();
  shells.botsLoaded = false;
  await using screen = await render(header("Year tab", hugo.id));
  shells.status = "connecting";
  shells.botsLoaded = true;
  await screen.rerender(header("Year tab", hugo.id));
  expect(panel()).toBe(restored);

  shells.status = "live";
  await screen.rerender(header("Year tab", hugo.id));
  await vi.waitFor(() => expect(panel()).toMatchObject({ isOpen: true, activeSurfaceId: "bot" }));
  expect(panel().surfaces.map((surface) => surface.id)).toEqual(["bot"]);
});

/** The header as ChatView feeds it on a draft: the bot's id as the draft keeps it. */
function DraftHeader(props: { readonly draftId: DraftId }) {
  return header("New thread", useDraftBotId(props.draftId), { isServerThread: false });
}

it("keeps a bot draft's tab through a reload, before the bot list arrives", async () => {
  resetPanel();
  shells.list = [];
  const draftId = "draft-1" as DraftId;
  useComposerDraftStore.setState({
    draftThreadsByThreadKey: { [draftId]: { environmentId: "environment", botId: hugo.id } },
  } as never);
  const ref = scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make("thread"));
  useRightPanelStore.getState().syncBotTab(ref, hugo, true);
  const restored = panel();
  shells.botsLoaded = false;
  await using screen = await render(<DraftHeader draftId={draftId} />);
  await screen.rerender(<DraftHeader draftId={draftId} />);
  expect(panel()).toBe(restored);

  shells.botsLoaded = true;
  await screen.rerender(<DraftHeader draftId={draftId} />);
  await vi.waitFor(() => expect(panel()).toMatchObject({ isOpen: true, activeSurfaceId: "bot" }));
  expect(panel().surfaces.map((surface) => surface.id)).toEqual(["bot"]);
  useComposerDraftStore.setState({ draftThreadsByThreadKey: {} });
});
