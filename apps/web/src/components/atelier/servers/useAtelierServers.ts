import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  isManagedSettingPath,
  type McpGatewayServer,
  type McpServerConfig,
} from "@yunoo/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useMessages } from "gt-react";

import { useManagedPolicy } from "~/state/managedPolicy";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope, useEnvironmentSessionAnswered } from "~/state/session";
import { mcpServerLabel } from "../../settings/McpServerDialog";
import { useMcpServerAccessKnown } from "../../settings/useMcpServerTry";

export interface AtelierServer {
  /** The key it is saved under, by which agents know it. */
  readonly name: string;
  /** The name it shows. */
  readonly label: string;
  readonly config: McpServerConfig;
  /** What the environment found on asking it; undefined until it has, and when it could not. */
  readonly status: McpGatewayServer | undefined;
}

export type ServerState =
  | "off"
  /** Agents start its command themselves: only a try tells whether it answers. */
  | "command"
  | "checking"
  | "unchecked"
  | "unreachable"
  | "sign-in"
  | "ready";

/** How a server is, for one that is slow or gone to say so without holding the others back. */
export function serverState(server: AtelierServer, checking: boolean): ServerState {
  if (!server.config.enabled) return "off";
  if (server.config.transport.type === "stdio") return "command";
  if (server.status === undefined) return checking ? "checking" : "unchecked";
  if (server.status.unavailable === "insecure-address") return "unchecked";
  if (server.status.signIn === "unreachable" || server.status.silent === true) return "unreachable";
  return server.status.signIn === "signed-out" ? "sign-in" : "ready";
}

/**
 * The servers added by hand to an environment: the same ones as in its settings, and no copy. With
 * `ask` false, it does not have the environment reach each of them.
 */
export function useAtelierServers(environmentId: EnvironmentId | null, ask = true) {
  const settings = useAtomValue(
    serverEnvironment.settingsValueAtom(environmentId ?? NO_ENVIRONMENT),
  );
  const known = useMcpServerAccessKnown(environmentId);
  const configs = settings?.mcpServers ?? {};
  const some = known && Object.keys(configs).length > 0;
  const gateway = useEnvironmentQuery(
    environmentId === null || !some || !ask
      ? null
      : serverEnvironment.mcpGatewayServers({ environmentId, input: {} }),
    useMessages(),
  );
  const canManage = useAtomValue(
    serverEnvironment.mcpGatewaySignInStart.permissionAtom(environmentId ?? NO_ENVIRONMENT),
  );
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const answered = useEnvironmentSessionAnswered(environmentId);
  const policy = useManagedPolicy(environmentId ?? NO_ENVIRONMENT);
  const statuses = new Map(gateway.data?.servers.map((server) => [server.name, server]));
  return {
    /** False on an environment that can't keep a server for some bots: Settings still has them. */
    known,
    /** With what this session may do, so that no button comes after the rest. */
    loaded: settings !== null && answered,
    configs,
    servers: known
      ? Object.entries(configs)
          .map(([name, config]): AtelierServer => ({
            name,
            label: mcpServerLabel(name, config),
            config,
            status: statuses.get(name),
          }))
          .toSorted((left, right) => left.label.localeCompare(right.label))
      : [],
    checking: gateway.data === null && gateway.error === null,
    refreshing: gateway.isPending,
    refresh: gateway.refresh,
    gatewayOn: gateway.data?.enabled ?? false,
    /** Whether this session may change a server, or run its command. */
    canEdit: canManage && canWrite && settings !== null,
    canAdd:
      canManage && canWrite && policy?.lockedSettings.includes("mcpServers") !== true && known,
    /** The organization that keeps this server as it is, if one does. */
    managedBy: (name: string) =>
      policy !== null && policy !== undefined && isManagedSettingPath(policy, `mcpServers.${name}`)
        ? policy.organization
        : null,
  };
}

export type AtelierServersView = ReturnType<typeof useAtelierServers>;

const NO_ENVIRONMENT = "" as EnvironmentId;
