import type { Bot, BotGroupId, BotId, EnvironmentId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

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
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  }) satisfies Bot;
const arthur = bot("arthur", "Arthur");
const camille = bot("camille", "Camille");
const GROUP = "pole-dev" as BotGroupId;

vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentBots: () => ({
    entries: [
      { environmentId: ENV, bot: camille },
      { environmentId: ENV, bot: arthur },
    ],
    loaded: true,
    answered: [ENV],
  }),
  useBotLayouts: () => [
    {
      environmentId: ENV,
      layout: {
        ungrouped: [camille.id],
        groups: [{ id: GROUP, name: "Dev", botIds: [arthur.id] }],
      },
    },
  ],
  useBotMail: () => [],
  useCanCreateBot: () => true,
}));
vi.mock(import("~/state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useVisibleThreadShells: () => [],
}));

import { useBotListStore } from "~/botListStore";
import { SidebarProvider } from "../ui/sidebar";
import { SidebarBotsSection } from "./SidebarBotsSection";

const props = {
  onOpenAll: vi.fn(),
  onOpenBot: vi.fn(),
  onOpenThread: vi.fn(),
  onCreateBot: vi.fn(),
};

const reset = () => useBotListStore.setState({ listCollapsed: false, collapsedGroups: [] });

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

it("folds a group, then the whole list, and keeps both for the next launch", async () => {
  reset();
  await using screen = await render(
    <SidebarProvider>
      <SidebarBotsSection {...props} />
    </SidebarProvider>,
  );
  await screen.getByRole("button", { name: /Dev/ }).click();
  expect(screen.container.querySelector("[data-testid=sidebar-bot-arthur]")).toBeNull();
  expect(screen.container.querySelector("[data-testid=sidebar-bot-camille]")).not.toBeNull();

  await screen.getByRole("button", { name: "Hide the bots" }).click();
  expect(screen.container.querySelector("[data-testid=sidebar-bot-camille]")).toBeNull();
  const saved = JSON.parse(localStorage.getItem("yunoo:bot-list:v1") ?? "{}");
  expect(saved.state.listCollapsed).toBe(true);
  expect(saved.state.collapsedGroups).toHaveLength(1);
});
