import { AuthSettingsWriteScope, type EnvironmentId, isManagedSettingPath } from "@yunoo/contracts";
import { type AtelierServer, mcpServerLabel } from "@yunoo/client-runtime/atelier/servers";
import { useAtomValue } from "@effect/atom-react";
import { useMessages } from "gt-react";

import { useManagedPolicy } from "~/state/managedPolicy";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope, useEnvironmentSessionAnswered } from "~/state/session";
import { useMcpServerAccessKnown } from "../../settings/useMcpServerTry";

export {
  type AtelierServer,
  type ServerState,
  serverState,
} from "@yunoo/client-runtime/atelier/servers";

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
