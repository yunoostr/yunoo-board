import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@yunoo/contracts";
import { Cause } from "effect";
import { AsyncResult } from "effect/reactivity";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { Children, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  mocks: {
    branchNaming: { onChange: (_patch: ServerSettingsPatch) => {} },
    updateSettings: vi.fn(),
    countSettledThreads: vi.fn(),
    alert: vi.fn(),
    /** What a server says now, once it differs from what the screen was drawn with. */
    current: null as ServerSettings | null,
    targets: [] as ReturnType<typeof environment>[],
    readOnly: new Set<string>(),
    projectSelected: false,
  },
}));

vi.mock("react-native", () => ({
  View: Children,
  Alert: { alert: mocks.alert },
  Pressable: ({
    children,
    disabled,
    onPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onPress: () => void;
    accessibilityLabel?: string;
  }) => (
    <button disabled={disabled} onClick={onPress} aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => AsyncResult.success({}),
  useAtomSet: () => () => {},
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: {},
  saveMobilePreferences: {},
}));
vi.mock("./components/WorktreeUsageSection", () => ({
  ConnectedWorktreeUsage: (props: { target: { label: string } }) => (
    <p>Disk space of {props.target.label}</p>
  ),
}));
vi.mock("./components/AutoSettleDaysField", () => ({ AutoSettleDaysField: () => null }));
vi.mock("./components/IssueTrackerSection", () => ({ IssueTrackerSection: () => null }));
vi.mock("./components/SourceControlProvidersSection", () => ({
  SourceControlProvidersSection: () => null,
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({}) }));
vi.mock("../../state/session", () => ({
  readEnvironmentScope: () => true,
  useEnvironmentsWithScope: () =>
    new Set(
      mocks.targets
        .map((target) => target.environmentId)
        .filter((environmentId) => !mocks.readOnly.has(environmentId)),
    ),
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    updateSettings: "updateSettings",
    countSettledThreads: "countSettledThreads",
    settingsValueAtom: () => "settings",
  },
}));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: { get: () => mocks.current } }));
vi.mock("../../state/environments", () => ({ useEnvironments: () => ({ environments: [] }) }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: string) =>
    command === "countSettledThreads" ? mocks.countSettledThreads : mocks.updateSettings,
}));
vi.mock("../threads/thread-settings-options", () => ({
  RUNTIME_MODE_CHOICES: [],
  withManagedRuntimeModeLimits: (choices: readonly unknown[]) => choices,
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    disabled,
    onPress,
  }: {
    label: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("./components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("./components/SettingsEnvironmentFilterHeader", () => ({
  useSettingsEnvironmentMenu: () => ({
    title: "Filter",
    icon: "line.3.horizontal.decrease.circle",
    items: [],
  }),
}));
vi.mock("./components/DatabaseStorageNotice", () => ({ DatabaseStorageNotice: () => null }));
vi.mock("./components/SettingsSection", () => ({ SettingsSection: Children }));
vi.mock("../../components/ui/ListChoiceRow", () => ({
  ListChoiceRow: (props: {
    label: string;
    selected: boolean;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button
      role="radio"
      aria-checked={props.selected}
      disabled={props.disabled}
      onClick={props.onPress}
    >
      {props.label}
    </button>
  ),
}));
vi.mock("./components/SettingsSwitchRow", () => ({
  SettingsSwitchRow: ({
    label,
    value,
    disabled,
    onValueChange,
  }: {
    label: string;
    value: boolean | null;
    disabled?: boolean;
    onValueChange: (value: boolean) => void;
  }) => (
    <button
      role="switch"
      aria-checked={value ?? "mixed"}
      disabled={disabled}
      onClick={() => onValueChange(!value)}
    >
      {label}
    </button>
  ),
}));
vi.mock("./components/SettingsRow", () => ({ SettingsRow: () => null }));
vi.mock("./components/BranchNamingSettings", () => ({
  BranchNamingSettings: (props: { onChange: (patch: ServerSettingsPatch) => void }) => {
    mocks.branchNaming.onChange = props.onChange;
    return null;
  },
}));
vi.mock("./settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => ({
    selectedTargets: mocks.targets,
    projectGroups: [
      {
        key: "project",
        label: "Project",
        members: mocks.targets.map((target) => ({
          project: { environmentId: target.environmentId, id: "project" },
        })),
      },
    ],
    selectedProjectKey: mocks.projectSelected ? "project" : null,
  }),
}));

import {
  SettingsThreadsRouteScreen,
  SettingsWorktreesRouteScreen,
} from "./SettingsServerControlsRouteScreen";

function environment(environmentId: string, label: string) {
  return {
    environmentId,
    label,
    connection: { phase: "connected" },
    serverConfig: {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        defaultAutoPull: false,
        sidebarAutoSettleOnMerge: false,
      } as ServerSettings,
      environment: {
        capabilities: {
          projectSettingsOverrides: true,
          threadAutoSettlement: true,
          worktreeUsage: true,
          settledThreadDeletion: true,
        },
      },
    },
  };
}

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  mocks.targets = [environment("local", "Local")];
  mocks.projectSelected = false;
  mocks.current = null;
  mocks.readOnly = new Set();
  mocks.alert.mockReset();
  mocks.countSettledThreads.mockReset();
  mocks.countSettledThreads.mockResolvedValue(AsyncResult.success({ count: 4 }));
  mocks.updateSettings.mockReset();
  mocks.updateSettings.mockResolvedValue(AsyncResult.success(undefined));
});

afterEach(() => {
  act(() => root.unmount());
});

describe("SettingsServerControlsRouteScreen", () => {
  it("sends a draft saved during a pending write once that write settles", async () => {
    const pending = Promise.withResolvers<AsyncResult.Success<void>>();
    mocks.updateSettings.mockReturnValueOnce(pending.promise);
    act(() => root.render(<SettingsWorktreesRouteScreen />));

    act(() => mocks.branchNaming.onChange({ branchNamingMode: "custom" }));
    act(() => mocks.branchNaming.onChange({ branchNameInstructions: "Use issue IDs." }));
    expect(mocks.updateSettings).toHaveBeenCalledOnce();

    await act(async () => pending.resolve(AsyncResult.success(undefined)));

    expect(mocks.updateSettings).toHaveBeenCalledTimes(2);
    expect(mocks.updateSettings).toHaveBeenLastCalledWith({
      environmentId: "local",
      input: {
        patch: { branchNamingMode: "custom", branchNameInstructions: "Use issue IDs." },
      },
    });
  });

  it("shows disk space only for servers recent enough to measure it", () => {
    const old = environment("old", "Old");
    old.serverConfig.environment.capabilities.worktreeUsage = false;
    mocks.targets = [environment("local", "Local"), old];
    act(() => root.render(<SettingsWorktreesRouteScreen />));
    expect(container.textContent).toContain("Disk space of Local");
    expect(container.textContent).not.toContain("Disk space of Old");
  });

  it("disables auto-settle when a selected environment cannot save settings", () => {
    const remote = environment("remote", "Remote");
    // Auto-settle rows skip a server without auto-settlement, but the page still saves to it.
    remote.serverConfig.environment.capabilities.threadAutoSettlement = false;
    mocks.targets = [environment("local", "Local"), remote];
    mocks.readOnly = new Set(["remote"]);
    act(() => root.render(<SettingsThreadsRouteScreen />));

    const autoSettle = [...container.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find(
      (button) => button.textContent === "Auto-settle merged threads",
    )!;
    expect(autoSettle.disabled).toBe(true);
  });

  describe("deleting settled threads", () => {
    const button = (label: string) =>
      [...container.querySelectorAll("button")].find((item) => item.textContent === label);
    const press = (label: string) => act(async () => button(label)!.click());
    const answer = (index: number) =>
      act(async () => mocks.alert.mock.lastCall![2][index].onPress());
    const [cancel, accept] = [0, 1];

    it("says how many threads go right away and saves only once accepted", async () => {
      act(() => root.render(<SettingsThreadsRouteScreen />));
      await press("3 days");
      expect(mocks.countSettledThreads).toHaveBeenCalledExactlyOnceWith({
        environmentId: "local",
        input: { projectId: null, afterDays: 3 },
      });
      expect(mocks.alert.mock.lastCall![1]).toContain("4 threads will be deleted right away.");
      expect(mocks.updateSettings).not.toHaveBeenCalled();
      expect((button("7 days") as HTMLButtonElement).disabled).toBe(true);

      await answer(cancel);
      expect(mocks.updateSettings).not.toHaveBeenCalled();

      await press("3 days");
      await answer(accept);
      expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
        environmentId: "local",
        input: { patch: { settledThreadDeleteAfterDays: 3 } },
      });
    });

    it("saves nothing when a machine cannot count its threads", async () => {
      mocks.countSettledThreads.mockResolvedValue(AsyncResult.failure(Cause.fail("offline")));
      act(() => root.render(<SettingsThreadsRouteScreen />));
      await press("1 day");
      expect(mocks.alert).toHaveBeenCalledOnce();
      expect(mocks.updateSettings).not.toHaveBeenCalled();
      expect((button("1 day") as HTMLButtonElement).disabled).toBe(false);
    });

    it("turns deletion off without asking", async () => {
      const { serverConfig } = mocks.targets[0]!;
      serverConfig.settings = { ...serverConfig.settings, settledThreadDeleteAfterDays: 7 };
      act(() => root.render(<SettingsThreadsRouteScreen />));
      expect(button("7 days")!.getAttribute("aria-checked")).toBe("true");
      await press("Never");
      expect(mocks.alert).not.toHaveBeenCalled();
      expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
        environmentId: "local",
        input: { patch: { settledThreadDeleteAfterDays: null } },
      });
    });

    it("is not offered when a selected machine is too old to apply it", () => {
      const old = environment("old", "Old");
      old.serverConfig.environment.capabilities.settledThreadDeletion = false;
      mocks.targets = [environment("local", "Local"), old];
      act(() => root.render(<SettingsThreadsRouteScreen />));
      expect(button("3 days")).toBeUndefined();
      expect(button("Auto-settle merged threads")).toBeDefined();
    });

    it.each(["3 days", "Use defaults"])(
      "keeps what else changed in the project while the question was open: %s",
      async (choice) => {
        const local = environment("local", "Local");
        const settings = (override: ServerSettings["projectSettingsOverrides"][ProjectId]) => ({
          ...local.serverConfig.settings,
          settledThreadDeleteAfterDays: 30,
          projectSettingsOverrides: { [ProjectId.make("project")]: override },
        });
        local.serverConfig.settings = settings({ settledThreadDeleteAfterDays: null });
        mocks.targets = [local];
        mocks.projectSelected = true;
        act(() => root.render(<SettingsThreadsRouteScreen />));
        await press(choice);
        // From the computer, for example.
        mocks.current = settings({ settledThreadDeleteAfterDays: null, defaultAutoPull: true });
        await answer(accept);
        expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
          environmentId: "local",
          input: {
            patch: {
              projectSettingsOverrides: {
                project: {
                  defaultAutoPull: true,
                  ...(choice === "3 days" ? { settledThreadDeleteAfterDays: 3 } : {}),
                },
              },
            },
          },
        });
      },
    );

    it("asks before a project goes back to its machine's delay", async () => {
      const local = environment("local", "Local");
      local.serverConfig.settings = {
        ...local.serverConfig.settings,
        settledThreadDeleteAfterDays: 30,
        projectSettingsOverrides: {
          [ProjectId.make("project")]: { settledThreadDeleteAfterDays: null },
        },
      };
      mocks.targets = [local];
      mocks.projectSelected = true;
      act(() => root.render(<SettingsThreadsRouteScreen />));
      expect(button("Never")!.getAttribute("aria-checked")).toBe("true");

      await press("Use defaults");
      expect(mocks.countSettledThreads).toHaveBeenCalledExactlyOnceWith({
        environmentId: "local",
        input: { projectId: "project", afterDays: 30 },
      });
      await answer(cancel);
      expect(mocks.updateSettings).not.toHaveBeenCalled();

      await press("Use defaults");
      await answer(accept);
      expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
        environmentId: "local",
        input: { patch: { projectSettingsOverrides: { project: null } } },
      });
    });
  });
});
