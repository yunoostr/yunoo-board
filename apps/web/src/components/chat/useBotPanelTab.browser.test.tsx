import { type Bot, type BotId, EnvironmentId, ThreadId } from "@yunoo/contracts";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { expect, it, vi } from "vite-plus/test";

import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { render } from "../../../test/render";
import { useBotPanelTab } from "./useBotPanelTab";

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
  // His main chat, as the server names it.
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
              ...(shells.mainThreadId === undefined
                ? {}
                : { mainThreadId: shells.mainThreadId as ThreadId }),
            },
          ],
    loaded: environmentId !== null && shells.botsLoaded,
  }),
}));
const environmentId = EnvironmentId.make("environment");
const threadId = ThreadId.make("thread");

function Chat({ autoOpen = true, sent = true }: { autoOpen?: boolean; sent?: boolean }) {
  useBotPanelTab({
    activeThreadEnvironmentId: environmentId,
    activeThreadId: threadId,
    isServerThread: sent,
    threadBotId: hugo.id,
    autoOpenBotTab: autoOpen,
  });
  return null;
}

const panel = () =>
  selectThreadRightPanelState(
    useRightPanelStore.getState().byThreadKey,
    scopeThreadRef(environmentId, threadId),
  );
const resetPanel = () => {
  shells.botsLoaded = true;
  shells.mainThreadId = "thread";
  useRightPanelStore.setState({ byThreadKey: {} });
};

it("puts the bot's tab first without opening the panel when it may not open by itself", async () => {
  resetPanel();
  await using screen = await render(<Chat autoOpen={false} />);
  await vi.waitFor(() => expect(panel().surfaces.map((surface) => surface.id)).toEqual(["bot"]));
  expect(panel().isOpen).toBe(false);
  await screen.unmount();

  resetPanel();
  await using wide = await render(<Chat />);
  await vi.waitFor(() => expect(panel()).toMatchObject({ isOpen: true, activeSurfaceId: "bot" }));
  void wide;
});

it("keeps a closed bot tab closed while the chat stays open", async () => {
  resetPanel();
  await using screen = await render(<Chat />);
  await vi.waitFor(() => expect(panel().surfaces).toHaveLength(1));
  useRightPanelStore.getState().closeSurface(scopeThreadRef(environmentId, threadId), "bot");
  // A rerender brings a new bot object and another open rule, as a refetch and a resize do.
  await screen.rerender(<Chat autoOpen={false} />);
  await screen.rerender(<Chat />);
  expect(panel().surfaces).toEqual([]);
});

it("drops the bot's tab once the thread is no longer its main chat", async () => {
  resetPanel();
  await using chat = await render(<Chat />);
  await vi.waitFor(() => expect(panel().surfaces.map((surface) => surface.id)).toEqual(["bot"]));
  shells.mainThreadId = "newer";
  await chat.rerender(<Chat />);
  await vi.waitFor(() => expect(panel().surfaces).toEqual([]));
});

it("leaves the bot's tab alone until the bots have arrived", async () => {
  resetPanel();
  const ref = scopeThreadRef(environmentId, threadId);
  // The panel as a reload restores it: open on the bot's tab.
  useRightPanelStore.getState().syncBotTab(ref, hugo, true);
  const restored = panel();
  shells.botsLoaded = false;
  await using screen = await render(<Chat />);
  await screen.rerender(<Chat />);
  expect(panel()).toBe(restored);

  shells.botsLoaded = true;
  await screen.rerender(<Chat />);
  await vi.waitFor(() => expect(panel()).toMatchObject({ isOpen: true, activeSurfaceId: "bot" }));
  expect(panel().surfaces.map((surface) => surface.id)).toEqual(["bot"]);
});

it("gives a draft no tab: it is a new task, never the bot's main chat", async () => {
  resetPanel();
  await using _screen = await render(<Chat sent={false} />);
  expect(panel().surfaces).toEqual([]);
});
