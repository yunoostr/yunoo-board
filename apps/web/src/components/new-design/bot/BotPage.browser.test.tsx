import type { Bot, BotId, EnvironmentId } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../../test/render";

const HOME = "home" as EnvironmentId;
const bot = {
  id: "felix" as BotId,
  name: "Felix",
  role: "Potter",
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

const allowed = Atom.make(true);
/** What the server says it can do: an older one knows less. */
const capabilities = vi.hoisted(() => ({ current: {} as { botsCreateBots?: boolean } }));
const send = vi.hoisted(() => vi.fn());
/** What the server has, and what the page was last sent: a cache can be behind. */
const server = vi.hoisted(() => {
  const readers = new Set<() => void>();
  const server = {
    instructions: "Look after the shop.",
    received: "Look after the shop.",
    subscribe: (reader: () => void) => {
      readers.add(reader);
      return () => void readers.delete(reader);
    },
    deliver: () => {
      server.received = server.instructions;
      for (const reader of readers) reader();
    },
    write: (text: string) => {
      server.instructions = text;
      server.deliver();
    },
  };
  return server;
});

vi.mock(import("~/state/bots"), async (importOriginal) => {
  const original = await importOriginal();
  const permitted = { permissionAtom: () => allowed };
  return {
    ...original,
    botEnvironment: {
      ...original.botEnvironment,
      update: { ...original.botEnvironment.update, ...permitted },
      remove: { ...original.botEnvironment.remove, ...permitted },
      setPicture: { ...original.botEnvironment.setPicture, ...permitted },
    },
    useEnvironmentBots: () => ({
      entries: [{ environmentId: HOME, bot }],
      loaded: true,
      answered: [HOME],
    }),
    useDisconnectedEnvironments: () => [],
    useBotDetails: () =>
      ({
        data: {
          instructions: useSyncExternalStore(server.subscribe, () => server.received),
          folder: "/home/me/.yunoo/bots/felix",
        },
        error: null,
      }) as never,
    useBotMemory: () => ({ data: "", error: null }) as never,
    useBotMail: () => [],
    useSkillLibrary: () => ({ data: null, error: null }) as never,
  };
});

vi.mock(import("~/state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useServerConfigs: () =>
    new Map([
      [HOME, { environment: { capabilities: capabilities.current }, settings: {} }],
    ]) as never,
}));

vi.mock(import("../../bots/useBotAutomations"), async (importOriginal) => ({
  ...(await importOriginal()),
  useBotAutomations: () =>
    ({
      state: "ready",
      automations: [],
      allTasks: [],
      tasks: [],
      failed: undefined,
      waiting: new Map(),
      timeZone: undefined,
    }) as never,
}));

vi.mock(import("~/state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: () => send as never,
}));

vi.mock(import("~/state/use-atom-query-runner"), () => ({
  useAtomQueryRunner: () =>
    (async () => {
      await Promise.resolve();
      server.deliver();
      return AsyncResult.success({ instructions: server.instructions });
    }) as never,
}));

vi.mock(import("~/state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: () => true,
}));

import { SidebarProvider } from "../../ui/sidebar";
import { BotPage } from "./BotPage";
import { dropText } from "./keptText";

const KEY = `bot-instructions:${HOME}:${bot.id}`;
const renderPage = () =>
  render(
    <SidebarProvider>
      <BotPage environmentId={HOME} botId={bot.id} />
    </SidebarProvider>,
  );

it("has no empty frame for a bot without a thread, an automation or a memory", async () => {
  await page.viewport(1440, 900);
  await using screen = await renderPage();
  await expect.element(screen.getByText("Felix has no thread yet.")).toBeVisible();
  await expect
    .element(screen.getByText("What Felix learns is kept here between threads."))
    .toBeVisible();
  // The settings are the only list.
  expect(screen.container.querySelectorAll("ul")).toHaveLength(1);
});

it("opens each setting from its line", async () => {
  await page.viewport(1440, 900);
  await using screen = await renderPage();
  for (const [line, inside] of [
    ["Permissions", "How much the bot may do without asking."],
    ["Merges alone", "Merge risk:low and risk:medium pull requests alone"],
    ["Projects", "Add project"],
    ["Skills", "Choose in the Atelier"],
    ["Folder", "Memory folder"],
  ] as const) {
    await screen.getByRole("button", { name: line, exact: false }).click();
    await expect.element(page.getByRole("dialog").getByText(inside).first()).toBeVisible();
    await screen.getByRole("heading", { name: "Felix" }).click();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  }
});

it("lets the owner say whether the bot creates others, on a server that knows it", async () => {
  await page.viewport(1440, 900);
  {
    await using screen = await renderPage();
    await expect
      .element(screen.getByRole("button", { name: "Merges alone", exact: false }))
      .toBeVisible();
    await expect.element(screen.getByText("Can create bots")).not.toBeInTheDocument();
  }
  capabilities.current = { botsCreateBots: true };
  send.mockReset().mockResolvedValue(AsyncResult.success(bot));
  try {
    await using screen = await renderPage();
    const line = screen.getByRole("button", { name: "Can create bots", exact: false });
    await expect.element(line).toHaveTextContent("Can create bots No");
    await line.click();
    await page.getByRole("switch", { name: "Can create bots" }).click();
    expect(send).toHaveBeenLastCalledWith({
      environmentId: HOME,
      input: { id: bot.id, createsBots: true },
    });
  } finally {
    capabilities.current = {};
  }
});

it("offers the face in the menu when a small window has no room for its button", async () => {
  await page.viewport(767, 900);
  await using screen = await renderPage();
  const button = screen.getByRole("button", { name: "Change face" });
  const menu = screen.getByRole("button", { name: "Actions for Felix" });
  await expect.element(button).not.toBeInTheDocument();
  await menu.click();
  await page.getByRole("menuitem", { name: "Change face" }).click();
  await expect.element(page.getByRole("dialog", { name: "Felix's face" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();

  await page.viewport(768, 900);
  await expect.element(button).toBeVisible();
  await menu.click();
  await expect.element(page.getByRole("menuitem", { name: "Name and role" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Change face" })).not.toBeInTheDocument();
});

it("loses no instruction when the server does not answer and the page is left", async () => {
  await page.viewport(1440, 900);
  dropText(KEY);
  send.mockReset().mockResolvedValue(AsyncResult.fail(new Error("The server did not answer.")));
  {
    await using screen = await renderPage();
    await screen
      .getByRole("region", { name: "Instructions" })
      .getByRole("button", { name: "Edit" })
      .click();
    await screen.getByRole("textbox", { name: "Instructions" }).fill("Fire the kiln at noon.");
    await expect
      .element(screen.getByText("Your text is kept on this device.", { exact: false }))
      .toBeVisible();
  }

  // Back on the page, still unsaved: the text is there, and "Try again" sends it.
  await using screen = await renderPage();
  const field = screen.getByRole("textbox", { name: "Instructions" });
  await expect.element(field).toHaveValue("Fire the kiln at noon.");
  const again = screen.getByRole("button", { name: "Try again" });
  await expect.element(again).toBeVisible();
  send.mockResolvedValue(AsyncResult.success(bot));
  await again.click();
  await expect.element(screen.getByText("Fire the kiln at noon.")).toBeVisible();
  await expect.element(again).not.toBeInTheDocument();
  expect(send).toHaveBeenLastCalledWith({
    environmentId: HOME,
    input: { id: bot.id, instructions: "Fire the kiln at noon." },
  });
});

/** Types over the instructions while the server refuses every save. */
async function typeUnsaved(screen: Awaited<ReturnType<typeof renderPage>>, text: string) {
  await screen
    .getByRole("region", { name: "Instructions" })
    .getByRole("button", { name: "Edit" })
    .click();
  await screen.getByRole("textbox", { name: "Instructions" }).fill(text);
  await expect
    .element(screen.getByText("Your text is kept on this device.", { exact: false }))
    .toBeVisible();
}

it("asks before a kept text replaces one that came while the error shows", async () => {
  await page.viewport(1440, 900);
  dropText(KEY);
  send.mockReset().mockResolvedValue(AsyncResult.fail(new Error("The server did not answer.")));
  try {
    await using screen = await renderPage();
    await typeUnsaved(screen, "Mine.");
    send.mockClear().mockResolvedValue(AsyncResult.success(bot));
    server.write("Written elsewhere.");
    const mine = screen.getByRole("button", { name: "Save mine" });
    await expect.element(mine).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
    await mine.click();
    await expect.poll(() => send.mock.calls.length).toBe(1);
    expect(send).toHaveBeenLastCalledWith({
      environmentId: HOME,
      input: { id: bot.id, instructions: "Mine." },
    });
  } finally {
    dropText(KEY);
    server.write("Look after the shop.");
  }
});

it("reads the server again before it sends a text an earlier visit kept", async () => {
  await page.viewport(1440, 900);
  dropText(KEY);
  send.mockReset().mockResolvedValue(AsyncResult.fail(new Error("The server did not answer.")));
  try {
    {
      await using screen = await renderPage();
      await typeUnsaved(screen, "Mine.");
    }
    // Changed while the page was closed: it opens on the old answer, still in the cache.
    server.instructions = "Written by Felix.";
    send.mockClear().mockResolvedValue(AsyncResult.success(bot));
    await using screen = await renderPage();
    await expect.element(screen.getByRole("button", { name: "Drop mine" })).toBeVisible();
    await expect
      .element(screen.getByRole("textbox", { name: "Instructions" }))
      .toHaveValue("Mine.");
    expect(send).not.toHaveBeenCalled();
    await screen.getByRole("button", { name: "Drop mine" }).click();
    await expect.element(screen.getByText("Written by Felix.")).toBeVisible();
    expect(send).not.toHaveBeenCalled();
  } finally {
    dropText(KEY);
    server.write("Look after the shop.");
  }
});

it("opens the dialog that adds a folder without the setting over it", async () => {
  await page.viewport(1440, 900);
  await using screen = await renderPage();
  await screen.getByRole("button", { name: "Projects", exact: false }).click();
  await page.getByRole("button", { name: "Add project" }).click();
  await page.getByRole("menuitem", { name: "Add folder…" }).click();
  await expect.element(page.getByRole("heading", { name: "Add folder" })).toBeVisible();
  await expect.element(page.getByRole("dialog", { name: "Projects" })).not.toBeInTheDocument();
});
