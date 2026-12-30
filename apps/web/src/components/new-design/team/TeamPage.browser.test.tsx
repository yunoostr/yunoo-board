import {
  type Bot,
  BotGroupId,
  type BotId,
  type BotLayout,
  type EnvironmentId,
} from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { create } from "zustand";

import "~/index.css";
import { render } from "../../../../test/render";

const HOME = "home" as EnvironmentId;
const bot = (id: string, name: string) =>
  ({
    id: id as BotId,
    name,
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
  }) satisfies Bot;
const BOTS = [bot("felix", "Felix"), bot("zoe", "Zoe")];

const useLayout = create<{ layout: BotLayout }>(() => ({ layout: { ungrouped: [], groups: [] } }));

vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentBots: () => ({
    entries: BOTS.map((each) => ({ environmentId: HOME, bot: each })),
    loaded: true,
    answered: [HOME],
  }),
  useBotLayouts: () => [
    {
      environmentId: HOME,
      layout: useLayout((state) => state.layout),
      loaded: true,
      status: "ready" as never,
    },
  ],
  useSaveBotLayout: () => async (_environmentId: EnvironmentId, layout: BotLayout) => {
    useLayout.setState({ layout });
  },
  useDisconnectedEnvironments: () => [],
  useCanCreateBot: () => true,
}));

import { SidebarProvider } from "../../ui/sidebar";
import { TeamPage } from "./TeamPage";

const renderPage = () =>
  render(
    <SidebarProvider>
      <TeamPage />
    </SidebarProvider>,
  );

const groups = () => useLayout.getState().layout.groups.map(({ name }) => name);

it("creates, renames, orders and deletes a group", async () => {
  await page.viewport(1440, 900);
  useLayout.setState({ layout: { ungrouped: ["felix", "zoe"] as Array<BotId>, groups: [] } });
  await using screen = await renderPage();
  for (const name of ["Shop", "Site"]) {
    await screen.getByRole("button", { name: "New group" }).click();
    await page.getByLabelText("Group name").fill(name);
    await page.getByRole("button", { name: "Save" }).click();
  }
  await expect.poll(groups).toEqual(["Shop", "Site"]);

  const act = async (group: string, action: string) => {
    await screen.getByRole("button", { name: group, exact: false }).first().hover();
    await screen.getByRole("button", { name: `Actions for the group ${group}` }).click();
    await page.getByRole("menuitem", { name: action }).click();
  };
  await act("Site", "Move up");
  await expect.poll(groups).toEqual(["Site", "Shop"]);
  await act("Site", "Rename group");
  await page.getByLabelText("Group name").fill("Website");
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(groups).toEqual(["Website", "Shop"]);
  await act("Shop", "Delete group");
  await expect.poll(groups).toEqual(["Website"]);
  // Its bots stay in the team.
  expect(useLayout.getState().layout.ungrouped).toEqual(["felix", "zoe"]);
});

it("shows one row per bot, by group, and says so when a tab has none", async () => {
  await page.viewport(1440, 900);
  useLayout.setState({
    layout: {
      ungrouped: ["zoe" as BotId],
      groups: [{ id: BotGroupId.make("shop"), name: "Shop", botIds: ["felix" as BotId] }],
    },
  });
  await using screen = await renderPage();
  await expect
    .element(screen.getByRole("region", { name: "Shop" }).getByText("Felix"))
    .toBeVisible();
  await expect
    .element(screen.getByRole("region", { name: "No group" }).getByText("Zoe"))
    .toBeVisible();
  await screen.getByRole("tab", { name: "Your turn", exact: false }).click();
  await expect.element(screen.getByText("No bot is waiting for you.")).toBeVisible();
});
