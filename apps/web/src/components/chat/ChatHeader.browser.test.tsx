import "~/index.css";

import { type Bot, type BotId, EnvironmentId, ThreadId } from "@yunoo/contracts";
import type { ReactNode } from "react";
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
  botsLoaded: true,
  botName: "Hugo",
  // Hugo's main chat, as the server names it.
  mainThreadId: "thread" as string | undefined,
}));
vi.mock(import("../../state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useBotsOf: (environmentId: EnvironmentId | null) => ({
    environmentId,
    // A copy on every call, as a refetched list gives: the tab must not follow object identity.
    bots:
      environmentId === null || !shells.botsLoaded
        ? []
        : [
            {
              ...hugo,
              name: shells.botName,
              ...(shells.mainThreadId === undefined
                ? {}
                : { mainThreadId: shells.mainThreadId as ThreadId }),
            },
          ],
    loaded: environmentId !== null && shells.botsLoaded,
  }),
}));
vi.mock(import("~/hooks/useThreadActionMenu"), () => ({
  useThreadActionMenu: () => ({ openMenu, closeMenu: () => {}, readMenu: () => null }),
}));

import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { render } from "../../../test/render";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { ChatHeader, useDetailsCardInline } from "./ChatHeader";
import { useDraftBotId } from "./ComposerBotPicker";

function header(
  title: string,
  threadBotId: BotId | null = null,
  options: {
    autoOpenBotTab?: boolean;
    isServerThread?: boolean;
    botOpenIn?: ReactNode;
    width?: number;
  } = {},
) {
  return (
    <div
      style={options.width === undefined ? undefined : { display: "flex", width: options.width }}
    >
      <ChatHeader
        threadBotId={threadBotId}
        {...(options.botOpenIn === undefined ? {} : { botOpenIn: options.botOpenIn })}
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
    </div>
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

it("shows the bot and its Settings on the bot's main chat only", async () => {
  shells.mainThreadId = "thread";
  await using screen = await render(header("Fix the year tab", hugo.id));
  await expect.element(screen.getByRole("link", { name: "Bots" })).toHaveAttribute("href", "/bots");
  await expect
    .element(screen.getByRole("button", { name: "Thread actions for Fix the year tab" }))
    .toHaveTextContent("Hugo\u200BTeam lead");
  await screen.getByRole("button", { name: "Settings" }).click();
  expect(screen.router?.state.location.pathname).toBe("/bots/environment/hugo/profile");

  shells.mainThreadId = "other";
  await screen.rerender(header("Fix the year tab", hugo.id));
  await expect.element(screen.getByRole("link", { name: "Bots" })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Settings" })).not.toBeInTheDocument();
});

const panel = () =>
  selectThreadRightPanelState(
    useRightPanelStore.getState().byThreadKey,
    scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make("thread")),
  );
const resetPanel = () => {
  shells.botsLoaded = true;
  shells.mainThreadId = "thread";
  useRightPanelStore.setState({ byThreadKey: {} });
};

it("puts the bot's tab first without opening the panel when it may not open by itself", async () => {
  resetPanel();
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

it("drops the bot's tab once the thread is no longer its main chat", async () => {
  resetPanel();
  await using chat = await render(header("Year tab", hugo.id));
  await vi.waitFor(() => expect(panel().surfaces.map((surface) => surface.id)).toEqual(["bot"]));
  shells.mainThreadId = "newer";
  await chat.rerender(header("Year tab", hugo.id));
  await vi.waitFor(() => expect(panel().surfaces).toEqual([]));
});

it("leaves the bot's tab alone until the bots have arrived", async () => {
  resetPanel();
  const ref = scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make("thread"));
  // The panel as a reload restores it: open on the bot's tab.
  useRightPanelStore.getState().syncBotTab(ref, hugo, true);
  const restored = panel();
  shells.botsLoaded = false;
  await using screen = await render(header("Year tab", hugo.id));
  await screen.rerender(header("Year tab", hugo.id));
  expect(panel()).toBe(restored);

  shells.botsLoaded = true;
  await screen.rerender(header("Year tab", hugo.id));
  await vi.waitFor(() => expect(panel()).toMatchObject({ isOpen: true, activeSurfaceId: "bot" }));
  expect(panel().surfaces.map((surface) => surface.id)).toEqual(["bot"]);
});

/** The header as ChatView feeds it on a draft: the bot's id as the draft keeps it. */
function DraftHeader(props: { readonly draftId: DraftId }) {
  return header("New thread", useDraftBotId(props.draftId), { isServerThread: false });
}

it("shows a bot draft's bot without its tab: a draft is a new task, never the main chat", async () => {
  resetPanel();
  const draftId = "draft-1" as DraftId;
  useComposerDraftStore.setState({
    draftThreadsByThreadKey: { [draftId]: { environmentId: "environment", botId: hugo.id } },
  } as never);
  await using screen = await render(<DraftHeader draftId={draftId} />);
  await expect.element(screen.getByRole("link", { name: "Bots" })).toBeInTheDocument();
  expect(panel().surfaces).toEqual([]);
  useComposerDraftStore.setState({ draftThreadsByThreadKey: {} });
});

it("shows a bot's role whole or not at all, never cut", async () => {
  resetPanel();
  const roleFits = () => {
    const line = document.querySelector("[data-bot-role-line]")!.getBoundingClientRect();
    const role = document
      .querySelector("[data-bot-role-line] > :last-child")!
      .getBoundingClientRect();
    if (role.top >= line.bottom) return false;
    expect(role.right).toBeLessThanOrEqual(line.right + 0.5);
    return true;
  };
  await using screen = await render(header("Year tab", hugo.id, { width: 900 }));
  await expect.element(screen.getByText("Team lead")).toBeInTheDocument();
  expect(roleFits()).toBe(true);

  shells.botName = "Hugo, who keeps every release of the year tab on schedule";
  await screen.rerender(header("Year tab", hugo.id, { width: 420 }));
  await expect.element(screen.getByText(shells.botName)).toBeInTheDocument();
  expect(roleFits()).toBe(false);
  shells.botName = "Hugo";
});

it("carries Open in in the header of a bot's main chat only", async () => {
  resetPanel();
  const openIn = <button type="button">Open in editor</button>;
  await using screen = await render(header("Year tab", hugo.id, { botOpenIn: openIn, width: 900 }));
  await expect.element(screen.getByRole("button", { name: "Open in editor" })).toBeVisible();

  shells.mainThreadId = "other";
  await screen.rerender(header("Year tab", hugo.id, { botOpenIn: openIn, width: 900 }));
  await expect
    .element(screen.getByRole("button", { name: "Open in editor" }))
    .not.toBeInTheDocument();
});

function DetailsCardPlacement(props: { readonly botId: BotId | null }) {
  const inline = useDetailsCardInline(
    EnvironmentId.make("environment"),
    ThreadId.make("thread"),
    props.botId,
    true,
  );
  return <output>{inline ? "on the canvas" : "from the header"}</output>;
}

it("keeps a bot chat's details card off the canvas, even before the bots arrive", async () => {
  resetPanel();
  shells.botsLoaded = false;
  await using bot = await render(<DetailsCardPlacement botId={hugo.id} />);
  await expect.element(bot.getByRole("status")).toHaveTextContent("from the header");
  shells.botsLoaded = true;
  await bot.rerender(<DetailsCardPlacement botId={hugo.id} />);
  await expect.element(bot.getByRole("status")).toHaveTextContent("from the header");

  // A thread the bot launched, and a project thread, keep the card on the canvas.
  shells.mainThreadId = "other";
  await bot.rerender(<DetailsCardPlacement botId={hugo.id} />);
  await expect.element(bot.getByRole("status")).toHaveTextContent("on the canvas");
  await bot.rerender(<DetailsCardPlacement botId={null} />);
  await expect.element(bot.getByRole("status")).toHaveTextContent("on the canvas");
});
