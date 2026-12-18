import type { Bot, BotId, EnvironmentId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const MAC = "mac" as EnvironmentId;
const VPS = "vps" as EnvironmentId;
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
    mergesAlone: false,
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  }) satisfies Bot;

const state = vi.hoisted(() => ({
  entries: [] as ReadonlyArray<{ environmentId: EnvironmentId; bot: Bot }>,
  disconnected: [] as ReadonlyArray<{ environmentId: EnvironmentId; label: string }>,
}));

vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentBots: () => ({ entries: state.entries, loaded: true, answered: [] }),
  useDisconnectedEnvironments: () => state.disconnected,
  useCanCreateBot: () => true,
}));

vi.mock(import("~/state/environments"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironment: (environmentId: EnvironmentId | null) =>
    environmentId === null
      ? null
      : ({
          environmentId,
          label: environmentId === VPS ? "VPS" : "Mac",
          serverConfig: null,
        } as never),
}));

import { SidebarProvider } from "../ui/sidebar";
import { BotsPage } from "./BotsPage";

const renderPage = () =>
  render(
    <SidebarProvider>
      <BotsPage />
    </SidebarProvider>,
  );

it("names the environment of each bot when the bots come from several", async () => {
  state.entries = [
    { environmentId: MAC, bot: bot("arthur", "Arthur") },
    { environmentId: VPS, bot: bot("arthur", "Arthur") },
  ];
  state.disconnected = [];
  await using screen = await renderPage();
  await expect.element(screen.getByLabelText("Machine, VPS")).toBeInTheDocument();
  await expect.element(screen.getByLabelText("Machine, Mac")).toBeInTheDocument();
});

it("shows no environment when the bots come from one, and says which one is disconnected", async () => {
  state.entries = [{ environmentId: MAC, bot: bot("arthur", "Arthur") }];
  state.disconnected = [{ environmentId: VPS, label: "VPS" }];
  await using screen = await renderPage();
  await expect.element(screen.getByText("Arthur")).toBeInTheDocument();
  expect(screen.container.querySelector("[data-slot=context-chip]")).toBeNull();
  await expect
    .element(screen.getByText("VPS is disconnected. Its bots are hidden until it reconnects."))
    .toBeInTheDocument();
});
