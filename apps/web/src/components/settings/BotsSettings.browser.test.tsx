import type { Bot, BotGroupId, BotId, EnvironmentId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const MAC = "mac" as EnvironmentId;
const VPS = "vps" as EnvironmentId;
const environment = (environmentId: EnvironmentId, label: string) => ({
  environmentId,
  label,
  displayUrl: null,
  serverConfig: null,
});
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
  scopeIds: [] as ReadonlyArray<string>,
  disconnected: [] as ReadonlyArray<{ environmentId: string; label: string }>,
  grouped: false,
  status: "ready" as "ready" | "unsupported" | "failed",
}));

/** Sets the mocked layout for one test; disposing puts it back. */
const layoutAs = (patch: { grouped?: boolean; status?: "ready" | "unsupported" | "failed" }) => {
  Object.assign(state, patch);
  return {
    [Symbol.dispose]: () => {
      state.grouped = false;
      state.status = "ready";
    },
  };
};

vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentBots: () => ({
    entries: [
      { environmentId: MAC, bot: bot("arthur", "Arthur Mac") },
      { environmentId: VPS, bot: bot("arthur", "Arthur VPS") },
    ],
    loaded: true,
    answered: [MAC, VPS],
  }),
  useBotLayouts: () =>
    [MAC, VPS].map((environmentId) => ({
      environmentId,
      loaded: state.status === "ready",
      status: state.status,
      layout: state.grouped
        ? {
            ungrouped: [],
            groups: [{ id: "pole" as BotGroupId, name: "Dev", botIds: ["arthur" as BotId] }],
          }
        : { ungrouped: ["arthur" as BotId], groups: [] },
    })),
  useDisconnectedEnvironments: () => state.disconnected as never,
  useCanCreateBot: () => true,
}));

vi.mock(import("./SettingsScopeContext"), async (importOriginal) => ({
  ...(await importOriginal()),
  useSettingsScope: () => {
    const environments = [environment(MAC, "This Mac"), environment(VPS, "VPS")].filter((entry) =>
      state.scopeIds.includes(entry.environmentId),
    );
    return {
      scope: { kind: "all", environmentIds: state.scopeIds },
      environments,
      connectedEnvironments: environments.filter(
        (entry) => !state.disconnected.some((gone) => gone.environmentId === entry.environmentId),
      ),
    } as never;
  },
}));

import { BotsSettings } from "./BotsSettings";

it("groups the bots by environment when the scope spans several", async () => {
  state.scopeIds = [MAC, VPS];
  state.disconnected = [];
  await using screen = await render(<BotsSettings />);
  await expect.element(screen.getByText("This Mac", { exact: true })).toBeInTheDocument();
  await expect.element(screen.getByText("VPS", { exact: true })).toBeInTheDocument();
  expect(
    screen.container.querySelector(`[data-testid="settings-bots-${MAC}"]`)?.textContent,
  ).toContain("Arthur Mac");
  expect(
    screen.container.querySelector(`[data-testid="settings-bots-${VPS}"]`)?.textContent,
  ).toContain("Arthur VPS");
});

it("lists only the bots of the chosen environment, without a group", async () => {
  state.scopeIds = [VPS];
  state.disconnected = [];
  await using screen = await render(<BotsSettings />);
  await expect.element(screen.getByText("Arthur VPS")).toBeInTheDocument();
  expect(screen.container.textContent).not.toContain("Arthur Mac");
  expect(screen.container.querySelector('[data-testid^="settings-bots-"]')).toBeNull();
});

it("opens New bot on the chosen environment, and on none when the scope spans several", async () => {
  state.disconnected = [];
  state.scopeIds = [VPS];
  {
    await using screen = await render(<BotsSettings />);
    await expect
      .element(screen.getByRole("link", { name: "New bot" }))
      .toHaveAttribute("href", expect.stringContaining(`environment=${VPS}`));
  }
  state.scopeIds = [MAC, VPS];
  await using screen = await render(<BotsSettings />);
  await expect
    .element(screen.getByRole("link", { name: "New bot" }))
    .toHaveAttribute("href", expect.not.stringContaining("environment="));
});

it("says when the chosen environment is disconnected", async () => {
  state.scopeIds = [VPS];
  state.disconnected = [{ environmentId: VPS, label: "VPS" }];
  await using screen = await render(<BotsSettings />);
  await expect
    .element(screen.getByText("VPS is disconnected. Its bots are hidden until it reconnects."))
    .toBeInTheDocument();
  // No empty list under the note: it says why there is nothing.
  expect(screen.container.textContent).not.toContain("New bot");
});

it("lists a group's bots under its name", async () => {
  state.scopeIds = [VPS];
  state.disconnected = [];
  using _layout = layoutAs({ grouped: true });
  await using screen = await render(<BotsSettings />);
  await expect.element(screen.getByTestId("settings-bot-group-pole")).toHaveTextContent("Dev");
  await expect.element(screen.getByText("Arthur VPS")).toBeInTheDocument();
});

it("says an older server cannot order or group, and offers no dead control", async () => {
  state.scopeIds = [VPS];
  state.disconnected = [];
  using _layout = layoutAs({ status: "unsupported" });
  await using screen = await render(<BotsSettings />);
  await expect.element(screen.getByText("Arthur VPS")).toBeInTheDocument();
  await expect
    .element(screen.getByText(/Update VPS to .* to order and group bots/))
    .toBeInTheDocument();
  expect(screen.container.textContent).not.toContain("New group");
  expect(screen.container.querySelector('[aria-label^="Move "]')).toBeNull();
});

it("says so, without the update button, when the layout failed for another reason", async () => {
  state.scopeIds = [VPS];
  state.disconnected = [];
  using _layout = layoutAs({ status: "failed" });
  await using screen = await render(<BotsSettings />);
  await expect.element(screen.getByTestId("settings-bots-layout-failed")).toBeInTheDocument();
  expect(screen.container.textContent).not.toContain("Update VPS");
  expect(screen.container.textContent).not.toContain("New group");
});
