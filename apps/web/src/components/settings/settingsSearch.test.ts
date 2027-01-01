import { describe, expect, it } from "vite-plus/test";
import { mFallback, type Msg } from "gt-react";

import {
  filterAvailableSettingsSearchItems,
  getSettingsSearchTargetScope,
  isSettingsSearchScopeAvailable,
  searchSettings,
  settingsNavGroups,
  SETTINGS_NAV_LABELS,
  SETTINGS_SECTION_LABELS,
  type SettingsSearchItem,
} from "./settingsSearch";

const ITEMS: ReadonlyArray<SettingsSearchItem> = [
  {
    id: "word-wrap",
    title: "Word wrap",
    to: "/settings/general",
    searchTerms: ["long lines in code previews"],
  },
  {
    id: "network-access",
    title: "Network access",
    to: "/settings/access",
    searchTerms: ["remote pairing backend"],
  },
  {
    id: "providers",
    title: "Providers",
    to: "/settings/providers",
    searchTerms: ["claude codex agents"],
  },
  {
    id: "provider-updates",
    title: "Update checks",
    to: "/settings/general",
  },
  {
    id: "automatic-updates",
    title: "Automatic updates",
    to: "/settings/general",
  },
];

describe("searchSettings", () => {
  it("matches titles, sections, and remembered setting details", () => {
    expect(searchSettings("word", ITEMS).map((item) => item.id)).toEqual(["word-wrap"]);
    expect(searchSettings("network", ITEMS).map((item) => item.id)).toEqual(["network-access"]);
    expect(searchSettings("sharing", ITEMS).map((item) => item.id)).toEqual(["network-access"]);
    expect(searchSettings("claude", ITEMS).map((item) => item.id)).toEqual(["providers"]);
    expect(searchSettings("long lines", ITEMS).map((item) => item.id)).toEqual(["word-wrap"]);
    const spanish = (message: string | Msg) =>
      message === "Word wrap" ? "Ajuste de línea" : mFallback(message);
    expect(searchSettings("ajuste", ITEMS, spanish).map((item) => item.id)).toEqual(["word-wrap"]);
    const sourceControlItems: ReadonlyArray<SettingsSearchItem> = [
      { id: "commit-style", title: "Commit style", to: "/settings/source-control" },
    ];
    for (const [section, nav] of [
      ["Versionshantering och ärenden", "Versioner och ärenden"],
      ["Page title", "Navigation: localized suffix"],
    ] as const) {
      const translate = (message: string | Msg) =>
        message === SETTINGS_NAV_LABELS["/settings/source-control"]
          ? nav
          : message === SETTINGS_SECTION_LABELS["/settings/source-control"]
            ? section
            : mFallback(message);
      for (const query of [section, nav]) {
        expect(
          searchSettings(query, sourceControlItems, translate).map((item) => item.id),
          query,
        ).toEqual(["commit-style"]);
      }
    }
    for (const query of ["fallback", "fallback agent", "fallback model"]) {
      expect(searchSettings(query)[0]).toMatchObject({
        id: "fallback-model",
        to: "/settings/threads",
        scope: "environment-defaults",
      });
    }
  });

  it("shows the Tools page in nav and search only when an environment has the Labs MCP gateway on", () => {
    for (const enabled of [false, true]) {
      const navPaths = settingsNavGroups(false, enabled, false, false, false).flatMap(
        (group) => group.paths,
      );
      const searchPaths = searchSettings(
        "mcp",
        filterAvailableSettingsSearchItems({
          hasEnvironment: true,
          hasProviderSettingsEnvironment: true,
          canManageLocalBackend: false,
          isWslSettingsRowVisible: false,
          hasThreadAutoSettlement: false,
          hasMcpGatewayEnvironment: enabled,
        }),
      ).map((item) => item.to);
      expect(navPaths.includes("/settings/tools")).toBe(enabled);
      expect(searchPaths.includes("/settings/tools")).toBe(enabled);
    }
  });

  it("shows the App protection page after Bots, only when bots use apps somewhere", () => {
    for (const enabled of [false, true]) {
      const agents = settingsNavGroups(true, true, true, enabled, false).find((group) =>
        group.paths.includes("/settings/bots"),
      );
      const searchPaths = searchSettings(
        "protect my apps",
        filterAvailableSettingsSearchItems({
          hasEnvironment: true,
          hasProviderSettingsEnvironment: true,
          canManageLocalBackend: false,
          isWslSettingsRowVisible: false,
          hasThreadAutoSettlement: false,
          hasAppProtectionEnvironment: enabled,
        }),
      ).map((item) => item.to);
      expect(agents?.paths[1]).toBe(enabled ? "/settings/app-protection" : "/settings/providers");
      expect(searchPaths.includes("/settings/app-protection")).toBe(enabled);
    }
  });

  it("shows the Vault page after Bots, only when a server keeps keys for bots", () => {
    for (const enabled of [false, true]) {
      const agents = settingsNavGroups(true, true, true, false, enabled).find((group) =>
        group.paths.includes("/settings/bots"),
      );
      const searchPaths = searchSettings(
        "vault",
        filterAvailableSettingsSearchItems({
          hasEnvironment: true,
          hasProviderSettingsEnvironment: true,
          canManageLocalBackend: true,
          isWslSettingsRowVisible: true,
          hasThreadAutoSettlement: true,
          hasSettledThreadDeletion: true,
          hasBotSecretsEnvironment: enabled,
        }),
        mFallback,
      ).map((item) => item.to);

      expect(agents?.paths[agents.paths.indexOf("/settings/bots") + 1]).toBe(
        enabled ? "/settings/vault" : "/settings/providers",
      );
      expect(searchPaths.includes("/settings/vault")).toBe(enabled);
    }
  });

  it("shows the Composio page in nav and search only when an environment has apps on", () => {
    for (const enabled of [false, true]) {
      const connections = settingsNavGroups(true, true, enabled, false, false).find((group) =>
        group.paths.includes("/settings/connections"),
      );
      const searchPaths = searchSettings(
        "composio",
        filterAvailableSettingsSearchItems({
          hasEnvironment: true,
          hasProviderSettingsEnvironment: true,
          canManageLocalBackend: false,
          isWslSettingsRowVisible: false,
          hasThreadAutoSettlement: false,
          hasAppsEnvironment: true,
          hasDesignEnvironment: true,
          hasComposioEnvironment: enabled,
        }),
      ).map((item) => item.to);
      expect(connections?.paths[0]).toBe(enabled ? "/settings/composio" : "/settings/connections");
      expect(searchPaths.includes("/settings/composio")).toBe(enabled);
      // The switch itself is always there to find.
      expect(searchPaths).toContain("/settings/labs");
    }
    expect(settingsNavGroups(true, false, true, true, false)).toBe(
      settingsNavGroups(true, false, true, true, false),
    );
  });

  it("finds what the sidebar lists in Appearance", () => {
    const found = searchSettings(
      "bots threads sidebar list",
      filterAvailableSettingsSearchItems({
        hasEnvironment: true,
        hasProviderSettingsEnvironment: true,
        canManageLocalBackend: false,
        isWslSettingsRowVisible: false,
        hasThreadAutoSettlement: false,
      }),
    ).map((item) => `${item.to}#${item.id}`);
    expect(found).toEqual(["/settings/appearance#bar"]);
  });

  it("matches query words across fields and ranks the strongest result first", () => {
    expect(searchSettings("pairing remote", ITEMS).map((item) => item.id)).toEqual([
      "network-access",
    ]);
    expect(
      searchSettings("remote pairing")
        .slice(0, 2)
        .map((item) => item.id),
    ).toEqual(["network-access", "connections-environment"]);
  });

  it("hides the mobile app setting until a store listing exists", () => {
    expect(searchSettings("App Store").map((item) => item.id)).not.toContain("mobile-app");
  });

  it("hides settings whose controls are unavailable", () => {
    const available = filterAvailableSettingsSearchItems({
      hasEnvironment: false,
      hasProviderSettingsEnvironment: false,
      canManageLocalBackend: false,
      isWslSettingsRowVisible: false,
      hasThreadAutoSettlement: false,
    });

    const gatedIds = new Set<string>([
      "follow-change-request-templates",
      "git-fetch-interval",
      "network-access",
      "provider-health-check-interval",
      "source-control-writer-model",
      "review-guide-model",
      "review-guide-instructions",
      "source-control-writing-style",
      "tailscale-https",
      "wsl-backend",
      "auto-settle-inactive-threads",
      "auto-settle-merged-threads",
      "days-before-auto-settle",
      "linked-environments",
    ]);
    expect(available.map((item) => item.id).filter((id) => gatedIds.has(id))).toEqual([]);
  });

  it("finds keybinding commands by label, command id, and default key", () => {
    expect(searchSettings("toggle sidebar")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("sidebar.toggle")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("mod+b")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("copy link")[0]).toMatchObject({
      id: "keybinding-thread.copyReference",
      to: "/settings/keybindings",
    });
  });

  it("opens Labs search results under All environments", () => {
    const labsItems = filterAvailableSettingsSearchItems({
      hasEnvironment: true,
      hasProviderSettingsEnvironment: true,
      canManageLocalBackend: true,
      isWslSettingsRowVisible: true,
      hasThreadAutoSettlement: true,
      hasPrimaryEnvironment: true,
      hasPeerLinkHost: true,
      hasFastWorktreeCheckoutEnvironment: true,
      hasAppsEnvironment: true,
      hasDesignEnvironment: true,
      hasTextGeneratorsEnvironment: true,
      hasSecretProvidersEnvironment: true,
      hasMcpGatewayEnvironment: true,
      hasComposioEnvironment: true,
    }).filter((item) => item.to === "/settings/labs");

    const blockedInAllScope = labsItems
      .filter(
        (item) =>
          !isSettingsSearchScopeAvailable(getSettingsSearchTargetScope(item.id)!.scope, "all"),
      )
      .map((item) => item.id);

    expect(blockedInAllScope).toEqual(["worktree-fast-checkout"]);
  });

  it("opens commit and pull request writing targets from project and checkout scopes", () => {
    for (const id of ["source-control-writing-style", "follow-change-request-templates"]) {
      const scope = getSettingsSearchTargetScope(id)!.scope;
      expect(isSettingsSearchScopeAvailable(scope, "project")).toBe(true);
      expect(isSettingsSearchScopeAvailable(scope, "checkout")).toBe(true);
    }
  });
});
