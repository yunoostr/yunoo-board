import {
  type AgentToolsList,
  type AgentToolsMcpServer,
  type AgentToolsSkill,
  type ProjectId,
  type ProviderInstanceId,
  type ResolvedMcpServer,
  type ServerProvider,
  type ServerSettings,
  type ThreadToolOverrides,
} from "@yunoo/contracts";
import { applyThreadToolOverrides, isSkillDisabled } from "@yunoo/shared/agentTools";
import { resolveProjectSettings } from "@yunoo/shared/projectSettings";
import { mcpServerSummary } from "@yunoo/shared/shownMcpServer";

import type { McpProviderSessionTools } from "@yunoo/provider-core/server/mcpSession";
import { mayUseMcpServer, type McpServerHolder } from "./mcpServerAccess.ts";

/**
 * A thread's tools from secret-materialized settings: project overrides, then
 * the thread's own, disabled servers and those the owner didn't give its bot
 * dropped: no switch brings one of those back. The fingerprint covers the full
 * config (a rotated secret counts) and is only compared, never sent.
 */
export function resolveAgentTools(
  settings: ServerSettings,
  projectId: ProjectId | null,
  holder: McpServerHolder,
  threadOverrides?: ThreadToolOverrides,
): McpProviderSessionTools {
  const effective = applyThreadToolOverrides(
    resolveProjectSettings(settings, projectId).settings,
    threadOverrides,
  );
  const servers: ResolvedMcpServer[] = Object.entries(effective.mcpServers)
    .filter(([, server]) => server.enabled && mayUseMcpServer(server.access, holder))
    .map(([name, server]) => ({ name, transport: server.transport }))
    .toSorted((left, right) => left.name.localeCompare(right.name));
  return agentTools(servers, effective.disabledSkills);
}

export function agentTools(
  servers: ReadonlyArray<ResolvedMcpServer>,
  skills: ReadonlyArray<string>,
  skillPaths: ReadonlyArray<string> = [],
): McpProviderSessionTools {
  const disabledSkills = [...new Set(skills)].toSorted();
  const disabledSkillPaths = [...new Set(skillPaths)].toSorted();
  const fingerprint =
    servers.length === 0 && disabledSkills.length === 0 && disabledSkillPaths.length === 0
      ? ""
      : JSON.stringify({
          servers,
          disabledSkills,
          ...(disabledSkillPaths.length === 0 ? {} : { disabledSkillPaths }),
        });
  return {
    servers,
    disabledSkills,
    ...(disabledSkillPaths.length === 0 ? {} : { disabledSkillPaths }),
    fingerprint,
  };
}

const byName = (left: { readonly name: string }, right: { readonly name: string }) =>
  left.name.localeCompare(right.name);

/**
 * What a thread's sessions get, for a client to show. Skills come from the
 * providers' own scans; one a provider's config already turns off is left out,
 * since yunoo can only add "off" rules.
 */
export function listAgentTools(input: {
  readonly settings: ServerSettings;
  readonly projectId: ProjectId | null;
  readonly holder: McpServerHolder;
  readonly overrides: ThreadToolOverrides | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
  /** The folder the thread's agents work in; its scanned skills replace the machine's, as in the composer. */
  readonly cwd?: string | undefined;
}): AgentToolsList {
  const project = resolveProjectSettings(input.settings, input.projectId).settings;
  const effective = applyThreadToolOverrides(project, input.overrides);
  const projectEntries =
    input.projectId === null
      ? undefined
      : input.settings.projectSettingsOverrides[input.projectId]?.mcpServers;
  const mcpServers = Object.entries(project.mcpServers)
    .map(([name, server]): AgentToolsMcpServer => {
      const withheld = !mayUseMcpServer(server.access, input.holder);
      const own = projectEntries !== undefined && Object.hasOwn(projectEntries, name);
      return {
        name,
        summary: mcpServerSummary(server.transport),
        definedBy: own && projectEntries[name]!.transport !== undefined ? "project" : "settings",
        settingsEnabled: server.enabled,
        enabled: effective.mcpServers[name]!.enabled && !withheld,
        ...(withheld ? { withheld } : {}),
      };
    })
    .toSorted(byName);
  const skills = new Map<
    string,
    { name: string; description?: string; providers: ProviderInstanceId[] }
  >();
  for (const provider of input.providers) {
    const workspace = provider.workspaceSnapshots?.find((snapshot) => snapshot.cwd === input.cwd);
    for (const skill of workspace?.skills ?? provider.skills) {
      if (!skill.enabled) continue;
      const key = skill.name.toLowerCase();
      const entry = skills.get(key) ?? {
        name: skill.name,
        ...(skill.description === undefined ? {} : { description: skill.description }),
        providers: [],
      };
      if (!entry.providers.includes(provider.instanceId)) entry.providers.push(provider.instanceId);
      skills.set(key, entry);
    }
  }
  return {
    mcpServers,
    skills: [...skills.values()]
      .map((skill): AgentToolsSkill => ({
        ...skill,
        settingsEnabled: !isSkillDisabled(project.disabledSkills, skill.name),
        enabled: !isSkillDisabled(effective.disabledSkills, skill.name),
      }))
      .toSorted(byName),
  };
}
