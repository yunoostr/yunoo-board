import { RegistryProvider } from "@effect/atom-react";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  type ServerSettings,
} from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import * as Cause from "effect/Cause";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import "~/index.css";

type Target = {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly settings: ServerSettings;
  readonly sources: Partial<Record<keyof ServerSettings, "project" | "environment">>;
};

const state = vi.hoisted(() => ({
  kind: "all" as "all" | "project",
  targets: [] as Target[],
  machineDays: null as number | null,
  oldServers: new Set<string>(),
  overrides: {} as ServerSettings["projectSettingsOverrides"],
  count: vi.fn(),
  update: vi.fn(),
  clear: vi.fn(),
  clearProjects: vi.fn(),
}));

vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.count) as never,
}));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
  useEnvironmentsWithScope: ((environments: readonly { environmentId: EnvironmentId }[]) =>
    new Set(environments.map((entry) => entry.environmentId))) as never,
}));
vi.mock(import("./SettingsScopeContext"), async (original) => {
  const context = () => {
    const ids = [...new Set(state.targets.map((target) => target.environmentId))];
    const environments = ids.map((environmentId) => ({
      environmentId,
      label: environmentId,
      displayUrl: null,
      connection: { phase: "connected" },
      serverConfig: {
        settings: {
          ...DEFAULT_SERVER_SETTINGS,
          settledThreadDeleteAfterDays: state.machineDays,
          projectSettingsOverrides: state.overrides,
        },
        environment: {
          platform: {},
          capabilities: { settledThreadDeletion: !state.oldServers.has(environmentId) },
        },
      },
    }));
    return {
      scope: { kind: state.kind, environmentIds: ids, members: [] },
      search: {},
      groups: [
        {
          displayName: "Garden planner",
          projectKey: "garden",
          memberProjects: [{ environmentId: ids[0], id: "garden" }],
        },
      ],
      environments,
      connectedEnvironments: environments,
      targets: state.targets,
      target: state.targets[0],
    };
  };
  return {
    ...(await original()),
    useSettingsScope: context as never,
    useOptionalSettingsScope: context as never,
  };
});
vi.mock(import("./useScopedSettings"), async (original) => ({
  ...(await original()),
  useUpdateScopedSettings: () => state.update,
  useClearScopedSettings: () => state.clear,
  useClearProjectOverrides: () => state.clearProjects,
}));

import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { ToastProvider } from "../ui/toast";
import { SettledThreadDeletionRow } from "./SettledThreadDeletionRow";

const studio = EnvironmentId.make("Studio");
const laptop = EnvironmentId.make("Laptop");
const garden = ProjectId.make("garden");

const target = (
  environmentId: EnvironmentId,
  days: number | null,
  projectId: ProjectId | null = null,
): Target => ({
  environmentId,
  projectId,
  settings: { ...DEFAULT_SERVER_SETTINGS, settledThreadDeleteAfterDays: days },
  sources: { settledThreadDeleteAfterDays: projectId === null ? "environment" : "project" },
});

/** Threads each machine would delete; null for a machine that cannot count them. */
function setup(targets: Target[], counts: Record<string, number | null> = {}) {
  state.kind = targets.some((entry) => entry.projectId !== null) ? "project" : "all";
  state.targets = targets;
  state.machineDays = targets[0]?.settings.settledThreadDeleteAfterDays ?? null;
  state.oldServers.clear();
  state.overrides = {};
  for (const spy of [state.update, state.clear, state.clearProjects, state.count]) spy.mockReset();
  state.count.mockImplementation(({ environmentId }: { environmentId: string }) => {
    const count = counts[environmentId] ?? null;
    return Promise.resolve(
      count === null ? AsyncResult.failure(Cause.die("offline")) : AsyncResult.success({ count }),
    );
  });
}

const row = () => (
  <RegistryProvider>
    <ToastProvider>
      <SettledThreadDeletionRow />
      <ConfirmDialogHost />
    </ToastProvider>
  </RegistryProvider>
);
const renderRow = () => render(row(), { router: "/settings/threads" });
const select = () => page.getByRole("combobox", { name: "Delete settled threads after" });
const choose = async (name: string) => {
  await select().click();
  await page.getByRole("option", { name, exact: true }).click();
};
const dialog = () => page.getByRole("alertdialog");

it("never deletes by default and offers the delays", async () => {
  setup([target(studio, null)]);
  await using _screen = await renderRow();
  await expect.element(select()).toHaveTextContent("Never");
  await select().click();
  await expect.element(page.getByRole("option", { name: "30 days" })).toBeVisible();
  expect(
    page
      .getByRole("option")
      .elements()
      .map((option) => option.textContent),
  ).toEqual(["Never", "1 day", "2 days", "3 days", "7 days", "30 days"]);
});

it("saves a delay once the person accepts what every machine would delete", async () => {
  setup([target(studio, null), target(laptop, null)], { Studio: 4, Laptop: 2 });
  await using _screen = await renderRow();
  await choose("3 days");
  await expect.element(dialog()).toMatchTextContent("Delete settled threads after 3 days?");
  await expect.element(dialog()).toMatchTextContent("6 threads will be deleted right away.");
  await expect.element(dialog()).toMatchTextContent("Deleted threads can't be recovered.");
  expect(state.count.mock.calls.map(([request]) => request)).toEqual([
    { environmentId: studio, input: { projectId: null, afterDays: 3 } },
    { environmentId: laptop, input: { projectId: null, afterDays: 3 } },
  ]);
  expect(state.update).not.toHaveBeenCalled();
  await dialog().getByRole("button", { name: "Delete automatically" }).click();
  await vi.waitFor(() =>
    expect(state.update.mock.calls).toEqual([[{ settledThreadDeleteAfterDays: 3 }]]),
  );
});

it("changes nothing on Cancel", async () => {
  setup([target(studio, 30)], { Studio: 1 });
  await using _screen = await renderRow();
  await choose("1 day");
  await expect.element(dialog()).toMatchTextContent("1 thread will be deleted right away.");
  await dialog().getByRole("button", { name: "Cancel" }).click();
  await expect.element(dialog()).not.toBeInTheDocument();
  await expect.element(select()).toHaveTextContent("30 days");
  expect(state.update).not.toHaveBeenCalled();
});

it("asks even when no thread goes right away", async () => {
  setup([target(studio, null)], { Studio: 0 });
  await using _screen = await renderRow();
  await choose("30 days");
  await expect.element(dialog()).toMatchTextContent("No thread will be deleted right away.");
  expect(state.update).not.toHaveBeenCalled();
});

it("changes nothing when one machine cannot count its threads", async () => {
  setup([target(studio, null), target(laptop, null)], { Studio: 4, Laptop: null });
  await using _screen = await renderRow();
  await choose("3 days");
  await expect
    .element(page.getByText("Could not count the threads this would delete. Try again."))
    .toBeVisible();
  await expect.element(select()).toHaveTextContent("Never");
  await expect.element(dialog()).not.toBeInTheDocument();
  expect(state.update).not.toHaveBeenCalled();
});

it("stops deleting without asking", async () => {
  setup([target(studio, 3)]);
  await using _screen = await renderRow();
  await choose("Never");
  expect(state.update.mock.calls).toEqual([[{ settledThreadDeleteAfterDays: null }]]);
  expect(state.count).not.toHaveBeenCalled();
});

it("is not offered while one selected machine runs an older server", async () => {
  setup([target(studio, null), target(laptop, null)]);
  state.oldServers.add(laptop);
  await using screen = await renderRow();
  await expect.element(select()).not.toBeInTheDocument();
  expect(screen.container.textContent).not.toContain("Delete settled threads");
});

it("asks before a project goes back to its machine's delay", async () => {
  setup([target(studio, null, garden)], { Studio: 5 });
  state.machineDays = 7;
  await using _screen = await renderRow();
  const reset = page.getByRole("button", { name: "Reset Delete settled threads after to default" });
  await reset.click();
  await expect.element(dialog()).toMatchTextContent("Delete settled threads after 7 days?");
  await expect.element(dialog()).toMatchTextContent("5 threads will be deleted right away.");
  expect(state.count.mock.calls).toEqual([
    [{ environmentId: studio, input: { projectId: garden, afterDays: 7 } }],
  ]);
  await dialog().getByRole("button", { name: "Cancel" }).click();
  await expect.element(dialog()).not.toBeInTheDocument();
  expect(state.clear).not.toHaveBeenCalled();

  await reset.click();
  await dialog().getByRole("button", { name: "Delete automatically" }).click();
  await vi.waitFor(() =>
    expect(state.clear.mock.calls).toEqual([[["settledThreadDeleteAfterDays"]]]),
  );
});

it("lets a project follow a machine that never deletes without asking", async () => {
  setup([target(studio, 3, garden)]);
  state.machineDays = null;
  await using _screen = await renderRow();
  await page.getByRole("button", { name: "Reset Delete settled threads after to default" }).click();
  await vi.waitFor(() => expect(state.clear).toHaveBeenCalledOnce());
  expect(state.count).not.toHaveBeenCalled();
});

it("asks before a machine resets the projects that keep their threads", async () => {
  setup([target(studio, 7)], { Studio: 5 });
  state.overrides = { [garden]: { settledThreadDeleteAfterDays: null } };
  await using _screen = await renderRow();
  await page.getByRole("button", { name: /Show where this value comes from/ }).click();
  await page.getByRole("button", { name: "Reset it" }).click();
  await expect.element(dialog()).toMatchTextContent("5 threads will be deleted right away.");
  expect(state.clearProjects).not.toHaveBeenCalled();
  await dialog().getByRole("button", { name: "Delete automatically" }).click();
  await vi.waitFor(() => expect(state.clearProjects).toHaveBeenCalledOnce());
});
