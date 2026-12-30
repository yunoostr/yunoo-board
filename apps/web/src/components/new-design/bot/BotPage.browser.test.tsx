import type { Bot, BotId, EnvironmentId } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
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
const send = vi.hoisted(() => vi.fn());
const server = vi.hoisted(() => ({ instructions: "Look after the shop." }));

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
        data: { instructions: server.instructions, folder: "/home/me/.yunoo/bots/felix" },
        error: null,
      }) as never,
    useBotMemory: () => ({ data: "", error: null }) as never,
    useBotMail: () => [],
    useSkillLibrary: () => ({ data: null, error: null }) as never,
  };
});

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

it("lets the person choose when the instructions changed under theirs", async () => {
  await page.viewport(1440, 900);
  dropText(KEY);
  send.mockReset().mockResolvedValue(AsyncResult.fail(new Error("The server did not answer.")));
  {
    await using screen = await renderPage();
    await screen
      .getByRole("region", { name: "Instructions" })
      .getByRole("button", { name: "Edit" })
      .click();
    await screen.getByRole("textbox", { name: "Instructions" }).fill("Mine.");
    await expect
      .element(screen.getByText("Your text is kept on this device.", { exact: false }))
      .toBeVisible();
  }
  server.instructions = "Written by Felix.";
  send.mockClear();
  try {
    await using screen = await renderPage();
    await expect
      .element(screen.getByRole("textbox", { name: "Instructions" }))
      .toHaveValue("Mine.");
    expect(send).not.toHaveBeenCalled();
    await screen.getByRole("button", { name: "Drop mine" }).click();
    await expect.element(screen.getByText("Written by Felix.")).toBeVisible();
    expect(send).not.toHaveBeenCalled();
  } finally {
    server.instructions = "Look after the shop.";
  }
});
