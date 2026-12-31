import { act, render, type Screen } from "../../../test/render";
import { RegistryProvider } from "@effect/atom-react";
import { DEFAULT_SERVER_SETTINGS, type StorageCleanupReport } from "@yunoo/contracts";
import { type ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

const state = vi.hoisted(() => ({
  settings: {} as typeof DEFAULT_SERVER_SETTINGS,
  targets: [] as Array<{ environmentId: string; settings: typeof DEFAULT_SERVER_SETTINGS }>,
  run: vi.fn(),
  update: vi.fn(),
  report: null as StorageCleanupReport | null,
  oldServers: new Set<string>(),
}));

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const report = Atom.make(() => ({ _tag: "Success", value: state.report, waiting: false }));
  const allowed = Atom.make(true);
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      storageCleanupReport: (() => report) as never,
      runStorageCleanup: {
        ...actual.serverEnvironment.runStorageCleanup,
        permissionAtom: () => allowed,
      },
    },
  };
});
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.run) as never,
}));
vi.mock(import("./SettingsScopeContext"), async (original) => ({
  ...(await original()),
  useSettingsScope: (() => {
    const environments = state.targets.map(({ environmentId, settings }) => ({
      environmentId,
      label: environmentId,
      serverConfig: {
        settings,
        environment: {
          capabilities: {
            storageCleanup: true,
            storageCleanupRun: true,
            settledWorktreeCleanup: true,
            worktreeUsage: !state.oldServers.has(environmentId),
          },
        },
      },
    }));
    return {
      scope: { kind: "all", environmentIds: environments.map((entry) => entry.environmentId) },
      environment: environments.length === 1 ? environments[0]! : null,
      environments,
      connectedEnvironments: environments,
      targets: state.targets.map((target) => ({ ...target, sources: {} })),
      target: null,
    };
  }) as never,
}));
vi.mock(import("./useScopedSettings"), async (original) => ({
  ...(await original()),
  useScopedSettings: (() => state.settings) as never,
  useScopedSettingsMixed: () => false,
  useScopedSettingsWriteAllowed: () => true,
  useUpdateScopedSettings: () => state.update,
  useClearScopedSettings: () => vi.fn(),
}));
vi.mock(import("./settingsLayout"), async (original) => ({
  ...(await original()),
  SettingsPageContainer: (({ children }: { children: ReactNode }) => children) as never,
  SettingsRow: ({ title, description, status, control, children }) => (
    <div>
      <h3>{title}</h3>
      {description}
      {status && (
        <div
          data-testid={`${title === "Delete old browser artifacts" ? "artifact" : "logs"}-retention-status`}
        >
          {status}
        </div>
      )}
      {control}
      {children}
    </div>
  ),
  SettingResetButton: (() => null) as never,
}));
vi.mock(import("../ui/toast"), async (original) => {
  const actual = await original();
  return { ...actual, toastManager: { ...actual.toastManager, add: vi.fn() } };
});

vi.mock("../chat/GlobalVoiceInputIndicator", () => ({ GlobalVoiceInputIndicator: () => null }));

import { NewDesignFrame } from "../../../test/newDesignFrame";
import { AppRouteModal } from "../AppRouteModal";
import { StorageCleanupSections, WorktreeCleanupSection } from "./StorageSettings";

function setup() {
  state.settings = {
    ...DEFAULT_SERVER_SETTINGS,
    storageCleanup: {
      worktreeKeepWhen: "uncommitted-changes",
      worktreeAfterDays: null,
      worktreeSettledAfterDays: null,
      worktreeOnMerge: false,
      worktreeOnDelete: false,
      worktreeUnchanged: false,
      browserArtifactsAfterDays: null,
      logsAfterDays: null,
    },
    projectSettingsOverrides: {},
  };
  state.targets = ["env-a", "env-b"].map((environmentId) => ({
    environmentId,
    settings: state.settings,
  }));
  state.report = null;
  state.oldServers.clear();
  state.run.mockReset();
  state.update.mockReset();
}

const panel = () => (
  <RegistryProvider>
    <StorageCleanupSections />
  </RegistryProvider>
);

const rule = "Delete old browser artifacts";
const ruleSwitch = (screen: Screen) => screen.getByRole("switch", { name: rule });
const daysInput = (screen: Screen) => screen.getByLabelText(`${rule} in days`);
const saves = () => state.update.mock.calls.map(([patch]) => patch.storageCleanup);
const withSavedAge = (days: number) => {
  state.settings = {
    ...state.settings,
    storageCleanup: { ...state.settings.storageCleanup, browserArtifactsAfterDays: days },
  };
};

it("saves a newly enabled retention rule only once its age is committed", async () => {
  setup();
  await using screen = await render(panel());
  await userEvent.click(ruleSwitch(screen));
  expect(state.update).not.toHaveBeenCalled();
  await expect.element(ruleSwitch(screen)).toBeChecked();
  await expect.element(daysInput(screen)).toHaveFocus();

  await userEvent.fill(daysInput(screen), "30");
  await userEvent.keyboard("{Enter}");
  expect(saves()).toEqual([{ browserArtifactsAfterDays: 30 }]);
  await expect.element(daysInput(screen)).toHaveFocus();
  await expect.element(ruleSwitch(screen)).toBeChecked();
});

it("discards an unsaved edit to a saved retention age on Escape without closing Settings", async () => {
  setup();
  withSavedAge(30);
  await using _screen = await render(
    <RegistryProvider>
      <NewDesignFrame>
        <AppRouteModal label="Settings">
          <StorageCleanupSections />
        </AppRouteModal>
      </NewDesignFrame>
    </RegistryProvider>,
    { router: "/settings/storage" },
  );
  const settings = page.getByRole("dialog", { name: "Settings" });
  const input = page.getByLabelText(`${rule} in days`);
  await expect.element(settings).toHaveFocus();

  for (const edit of ["1", "", "+"]) {
    await userEvent.fill(input, edit);
    await userEvent.keyboard("{Escape}");
    await expect.element(settings).toHaveAttribute("data-open");
    await expect.element(input).toHaveValue("30");
    await expect.element(input).toHaveFocus();
    expect(state.update).not.toHaveBeenCalled();
  }

  await userEvent.keyboard("5");
  await expect.element(input).toHaveValue("5");
  await userEvent.keyboard("{Escape}");
  await expect.element(settings).toHaveAttribute("data-open");
  await expect.element(input).toHaveValue("30");
  await expect.element(input).toHaveFocus();
  expect(state.update).not.toHaveBeenCalled();

  const paste = (text: string) =>
    act(() => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
      input
        .element()
        .dispatchEvent(
          new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
        );
    });

  await paste("1");
  await expect.element(input).toHaveValue("1");
  await userEvent.keyboard("{Escape}");
  await expect.element(settings).toHaveAttribute("data-open");
  await expect.element(input).toHaveValue("30");
  await expect.element(input).toHaveFocus();
  expect(state.update).not.toHaveBeenCalled();

  await paste("+");
  await expect.element(input).toHaveValue("30");
  await userEvent.keyboard("{Escape}");
  await expect.element(settings).not.toBeInTheDocument();
  expect(state.update).not.toHaveBeenCalled();
});

it("saves a stepped first age only once it is committed", async () => {
  setup();
  await using screen = await render(panel());
  await userEvent.click(ruleSwitch(screen));
  await userEvent.click(screen.getByRole("button", { name: `Increase ${rule}` }));
  await userEvent.keyboard("{ArrowUp}");
  await expect.element(daysInput(screen)).toHaveValue("10");
  expect(state.update).not.toHaveBeenCalled();
  await userEvent.keyboard("{Enter}");
  expect(saves()).toEqual([{ browserArtifactsAfterDays: 10 }]);
});

const keepingUnsentWork = "Unsent work is kept.";
const deletingUntracked = "Deletes untracked and ignored files, including .env.";
const deletingWithThreads = "Remove unused worktrees when active or archived threads are deleted.";
const keepingLocalChanges = "Worktrees with local changes are kept.";
const cleanupRules = async () => {
  const screen = await render(
    <RegistryProvider>
      <WorktreeCleanupSection />
    </RegistryProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Advanced" }));
  return screen;
};
const keepWhen = (worktreeKeepWhen: "tracked-changes" | "uncommitted-changes") => ({
  ...state.settings,
  storageCleanup: { ...state.settings.storageCleanup, worktreeKeepWhen },
});

it("promises to keep unsent work and untracked files on a server that does", async () => {
  setup();
  await using screen = await cleanupRules();
  expect(screen.container.textContent.split(keepingUnsentWork)).toHaveLength(3);
  expect(screen.container.textContent).toContain("Keeps edits and untracked files.");
  expect(screen.container.textContent).not.toContain("Edited tracked files");
});

it("never says an older server keeps what it deletes, and lets its rule be changed", async () => {
  setup();
  state.settings = keepWhen("tracked-changes");
  state.targets = [{ environmentId: "env-a", settings: state.settings }];
  state.oldServers.add("env-a");
  await using screen = await cleanupRules();
  const text = screen.container.textContent;
  expect(text).not.toContain(keepingUnsentWork);
  expect(text).toContain("Remove worktrees whose pull request is merged and whose commits");
  expect(text).toContain(deletingUntracked);
  expect(text).toContain(deletingWithThreads);
  expect(text).not.toContain(keepingLocalChanges);
  const choice = screen.getByRole("combobox", { name: "Keep working copies with local changes" });
  await expect.element(choice).toHaveTextContent("Edited tracked files");
  await userEvent.click(choice);
  await userEvent.click(page.getByRole("option", { name: "Uncommitted changes" }));
  expect(saves()).toEqual([{ worktreeKeepWhen: "uncommitted-changes" }]);
});

it("still says what an older server does keep", async () => {
  setup();
  state.settings = keepWhen("uncommitted-changes");
  state.targets = [{ environmentId: "env-a", settings: state.settings }];
  state.oldServers.add("env-a");
  await using screen = await cleanupRules();
  expect(screen.container.textContent).toContain(`${deletingWithThreads} ${keepingLocalChanges}`);
});

it("says what the least careful of several machines does", async () => {
  setup();
  state.targets = [
    { environmentId: "env-a", settings: state.settings },
    { environmentId: "env-b", settings: keepWhen("tracked-changes") },
  ];
  state.oldServers.add("env-b");
  await using screen = await cleanupRules();
  expect(screen.container.textContent).not.toContain(keepingUnsentWork);
  expect(screen.container.textContent).not.toContain("Keeps edits and untracked files.");
  expect(screen.container.textContent).not.toContain(keepingLocalChanges);
  expect(screen.container.textContent).toContain(deletingUntracked);
});
