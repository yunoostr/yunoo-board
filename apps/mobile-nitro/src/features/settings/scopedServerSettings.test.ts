import { describe, expect, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  ProjectId,
  type ProjectSettingsOverrides,
  type ServerConfig,
  type ServerSettings,
} from "@yunoo/contracts";

import {
  clampAutoSettleDays,
  deletionsAfterClear,
  planAutoSettleSettingsSync,
  planMobileScopedSettingsClear,
  planMobileScopedSettingsPatch,
  resolveMobileSettingsTargets,
  toggleSettingsEnvironment,
  uniformMobileSetting,
  withCurrentSettings,
} from "./scopedServerSettings.ts";

function makeConfig(overrides: Partial<ServerSettings> = {}): ServerConfig {
  return {
    settings: { ...DEFAULT_SERVER_SETTINGS, ...overrides },
    providers: [],
    environment: {
      environmentId: EnvironmentId.make("env-a"),
      label: "Mac",
      serverVersion: "1.0.0",
      platform: { os: "darwin", arch: "arm64" },
      capabilities: {},
    },
  } as unknown as ServerConfig;
}

describe("scopedServerSettings", () => {
  const envA = EnvironmentId.make("env-a");
  const envB = EnvironmentId.make("env-b");
  const proj1 = ProjectId.make("proj-1");

  it("plans project-scoped overrides and clears them back to environment defaults", () => {
    const envs = [
      {
        environmentId: envA,
        label: "Studio",
        serverConfig: makeConfig({
          branchNamingMode: "static",
          branchNamePrefix: "yunoo/",
          projectSettingsOverrides: {
            [proj1]: { branchNamePrefix: "feat/" },
          },
        }),
      },
    ];
    const targets = resolveMobileSettingsTargets(envs, [{ environmentId: envA, id: proj1 }]);
    expect(targets).toHaveLength(1);
    expect(targets[0]?.settings.branchNamePrefix).toBe("feat/");
    expect(targets[0]?.sources.branchNamePrefix).toBe("project");

    const patchWrites = planMobileScopedSettingsPatch(targets, true, {
      branchNameInstructions: "Use ticket IDs",
    });
    expect(patchWrites).toEqual([
      {
        environmentId: envA,
        patch: {
          projectSettingsOverrides: {
            [proj1]: { branchNamePrefix: "feat/", branchNameInstructions: "Use ticket IDs" },
          },
        },
      },
    ]);

    const clearWrites = planMobileScopedSettingsClear(targets, ["branchNamePrefix"]);
    expect(clearWrites).toEqual([
      {
        environmentId: envA,
        patch: {
          projectSettingsOverrides: {
            [proj1]: null,
          },
        },
      },
    ]);
  });

  it("detects mixed settings and cross-environment auto-settle mismatches", () => {
    const envs = [
      {
        environmentId: envA,
        label: "Mac",
        serverConfig: makeConfig({
          sidebarAutoSettleOnMerge: true,
          sidebarAutoSettleAfterDays: 7,
        }),
      },
      {
        environmentId: envB,
        label: "Linux",
        serverConfig: makeConfig({
          sidebarAutoSettleOnMerge: true,
          sidebarAutoSettleAfterDays: 14,
        }),
      },
    ];
    const targets = resolveMobileSettingsTargets(envs, null);
    expect(uniformMobileSetting(targets, "sidebarAutoSettleOnMerge")).toBe(true);
    expect(uniformMobileSetting(targets, "sidebarAutoSettleAfterDays")).toBeNull();

    const sync = planAutoSettleSettingsSync(
      { environmentId: envA, projectId: null, settings: targets[0]!.settings },
      targets.map((t) => ({
        environmentId: t.environment.environmentId,
        projectId: t.projectId,
        label: t.environment.label,
        settings: t.settings,
      })),
    );
    expect(sync.patch).toEqual({ sidebarAutoSettleAfterDays: 7, sidebarAutoSettleOnMerge: true });
    expect(sync.mismatches.map((m) => m.label)).toEqual(["Linux"]);
  });

  it("toggles environment filter and clamps auto-settle days", () => {
    const available = [{ environmentId: envA }, { environmentId: envB }];
    const toggled = toggleSettingsEnvironment(null, available, envA);
    expect(toggled ? [...toggled] : null).toEqual([envB]);
    expect(toggleSettingsEnvironment(toggled, available, envA)).toBeNull();
    expect(clampAutoSettleDays(0)).toBe(MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS);
    expect(clampAutoSettleDays(999)).toBe(MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS);
    expect(clampAutoSettleDays(14.4)).toBe(14);
  });

  it("finds the machine delay a project falls back to when its own is cleared", () => {
    const machine = (environmentId: EnvironmentId, override: ProjectSettingsOverrides) => ({
      environmentId,
      label: "Studio",
      serverConfig: makeConfig({
        settledThreadDeleteAfterDays: 30,
        projectSettingsOverrides: { [proj1]: override },
      }),
    });
    const targets = resolveMobileSettingsTargets(
      [
        machine(envA, { settledThreadDeleteAfterDays: null }),
        // This one already follows its machine, so clearing it changes nothing.
        machine(envB, { branchNamePrefix: "feat/" }),
      ],
      [
        { environmentId: envA, id: proj1 },
        { environmentId: envB, id: proj1 },
      ],
    );
    expect(targets[0]?.settings.settledThreadDeleteAfterDays).toBeNull();
    expect(deletionsAfterClear(targets)).toEqual([
      { environmentId: envA, projectId: proj1, afterDays: 30 },
    ]);
  });

  it("writes a project from the settings of now, not from those the screen was drawn with", () => {
    const before = makeConfig({
      projectSettingsOverrides: { [proj1]: { branchNamePrefix: "feat/" } },
    });
    const targets = resolveMobileSettingsTargets(
      [{ environmentId: envA, label: "Studio", serverConfig: before }],
      [{ environmentId: envA, id: proj1 }],
    );
    const now = makeConfig({
      projectSettingsOverrides: { [proj1]: { branchNamePrefix: "feat/", defaultAutoPull: true } },
    }).settings;
    const plan = (current: ServerSettings | null) =>
      planMobileScopedSettingsPatch(
        withCurrentSettings(targets, () => current),
        true,
        { settledThreadDeleteAfterDays: 3 },
      )[0]?.patch.projectSettingsOverrides;
    expect(plan(now)).toEqual({
      [proj1]: {
        branchNamePrefix: "feat/",
        defaultAutoPull: true,
        settledThreadDeleteAfterDays: 3,
      },
    });
    // Without news from the server, what the screen knows still counts.
    expect(plan(null)).toEqual({
      [proj1]: { branchNamePrefix: "feat/", settledThreadDeleteAfterDays: 3 },
    });
  });
});
