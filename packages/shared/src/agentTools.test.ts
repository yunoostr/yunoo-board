import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  BotId,
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  requiredScopesForServerSettingsPatch,
  ServerSettings,
  type McpServerAccess,
  type McpServerConfig,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { applyThreadToolOverrides } from "./agentTools.ts";
import { resolveProjectSettings } from "./projectSettings.ts";
import { applyServerSettingsPatch } from "./serverSettings.ts";

const projectId = ProjectId.make("project-a");

const linear: McpServerConfig = {
  enabled: true,
  transport: { type: "http", url: "https://mcp.linear.app/mcp", headers: [] },
};
const supabase: McpServerConfig = {
  enabled: true,
  transport: {
    type: "stdio",
    command: "npx",
    args: ["-y", "@supabase/mcp-server-supabase"],
    env: [{ name: "SUPABASE_ACCESS_TOKEN", value: "env-token", sensitive: true }],
  },
};

describe("project tools overrides", () => {
  it("merges servers per name so environment servers still reach the project", () => {
    const projectSupabase: McpServerConfig = {
      enabled: true,
      transport: { ...supabase.transport, args: ["--project-ref", "project-db"] } as never,
    };
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      mcpServers: { linear, supabase, sentry: linear },
      projectSettingsOverrides: {
        [projectId]: {
          mcpServers: {
            // Replaces the environment's server of the same name.
            supabase: projectSupabase,
            // Switches an inherited server off without restating it.
            sentry: { enabled: false },
            // A switch for a server the environment no longer has is ignored,
            // including names an object inherits.
            removed: { enabled: true },
            constructor: { enabled: true },
            playwright: {
              enabled: true,
              transport: { type: "stdio", command: "npx", args: ["@playwright/mcp"], env: [] },
            },
          },
        },
      },
    } satisfies ServerSettings;

    const resolved = resolveProjectSettings(settings, projectId);

    expect(resolved.sources.mcpServers).toBe("project");
    expect(resolved.settings.mcpServers).toEqual({
      linear,
      supabase: projectSupabase,
      sentry: { ...linear, enabled: false },
      playwright: {
        enabled: true,
        transport: { type: "stdio", command: "npx", args: ["@playwright/mcp"], env: [] },
      },
    });
  });

  it("turns skills off and back on per project over the environment list", () => {
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      disabledSkills: ["grill-me", "prepare-pr"],
      projectSettingsOverrides: {
        [projectId]: { disabledSkills: { "prepare-pr": false, "expo-deployment": true } },
      },
    } satisfies ServerSettings;

    expect(resolveProjectSettings(settings, projectId).settings.disabledSkills).toEqual([
      "expo-deployment",
      "grill-me",
    ]);
    expect(resolveProjectSettings(settings, null).settings.disabledSkills).toEqual([
      "grill-me",
      "prepare-pr",
    ]);
  });
});

describe("thread tool overrides", () => {
  const effective = {
    disabledSkills: ["Playwright"],
    mcpServers: { linear: { ...linear, enabled: false }, supabase },
  };

  it("lets a thread switch servers and skills either way, skipping servers settings lack", () => {
    expect(
      applyThreadToolOverrides(effective, {
        mcpServers: { linear: true, supabase: false, missing: true },
        skills: { playwright: true, "grill-me": false },
      }),
    ).toEqual({
      disabledSkills: ["grill-me"],
      mcpServers: { linear, supabase: { ...supabase, enabled: false } },
    });
  });
});

describe("mcpServers patches", () => {
  it("replaces one server at a time and removes it with null", () => {
    const current = { ...DEFAULT_SERVER_SETTINGS, mcpServers: { linear, supabase } };
    const switched: McpServerConfig = {
      enabled: true,
      transport: { type: "http", url: "https://example.com/mcp", headers: [] },
    };

    const next = applyServerSettingsPatch(current, {
      mcpServers: { supabase: switched, linear: null },
    });

    // A stdio server edited into an http one keeps no stdio fields.
    expect(next.mcpServers).toEqual({ supabase: switched });
  });

  it("keeps who gets a server, whatever a patch says or leaves out", () => {
    const access: McpServerAccess = {
      bots: [{ id: BotId.make("itadori"), since: "2026-12-01T00:00:00.000Z" }],
      withoutBot: false,
    };
    const current = {
      ...DEFAULT_SERVER_SETTINGS,
      mcpServers: { linear: { ...linear, label: "Tickets", access }, supabase },
    };
    // A client from before the choice sends the server without it.
    const old = applyServerSettingsPatch(current, {
      mcpServers: { linear: { ...linear, enabled: false } },
    });
    expect(old.mcpServers.linear).toEqual({ ...linear, enabled: false, label: "Tickets", access });
    const open = { bots: [], withoutBot: true };
    const patched = applyServerSettingsPatch(current, {
      mcpServers: {
        linear: { ...linear, label: "Issues", access: open },
        supabase: { ...supabase, access: open },
        added: { ...linear, access: { bots: [], withoutBot: false } },
      },
    });
    expect(patched.mcpServers).toEqual({
      linear: { ...linear, label: "Issues", access },
      supabase,
      added: { ...linear, access: { bots: [], withoutBot: false } },
    });
  });

  it("keeps who gets a server when a project puts its own under the name", () => {
    const access: McpServerAccess = { bots: [], withoutBot: false };
    const { settings } = resolveProjectSettings(
      {
        ...DEFAULT_SERVER_SETTINGS,
        mcpServers: { linear: { ...linear, access }, supabase },
        projectSettingsOverrides: {
          [projectId]: { mcpServers: { linear: supabase, supabase: linear, own: linear } },
        },
      },
      projectId,
    );
    expect(settings.mcpServers).toEqual({
      linear: { ...supabase, access },
      supabase: linear,
      own: linear,
    });
  });

  it("needs provider management to define a server, not to switch one for a project", () => {
    expect(requiredScopesForServerSettingsPatch({ mcpServers: { linear } })).toEqual([
      AuthProvidersManageScope,
    ]);
    expect(
      requiredScopesForServerSettingsPatch({
        projectSettingsOverrides: { [projectId]: { mcpServers: { linear } } },
      }),
    ).toEqual([AuthSettingsWriteScope, AuthProvidersManageScope]);
    expect(
      requiredScopesForServerSettingsPatch({
        projectSettingsOverrides: { [projectId]: { mcpServers: { linear: { enabled: false } } } },
      }),
    ).toEqual([AuthSettingsWriteScope]);
    expect(requiredScopesForServerSettingsPatch({ disabledSkills: ["grill-me"] })).toEqual([
      AuthSettingsWriteScope,
    ]);
  });
});
