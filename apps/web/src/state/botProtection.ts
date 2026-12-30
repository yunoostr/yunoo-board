import { createBotProtectionEnvironmentAtoms } from "@yunoo/client-runtime/state/botProtection";
import { AuthProvidersManageScope, type EnvironmentId } from "@yunoo/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { useServerConfigs } from "./entities";
import { useEnvironmentQuery } from "./query";
import { useEnvironmentScope } from "./session";

export const botProtectionEnvironment = createBotProtectionEnvironmentAtoms(connectionAtomRuntime);

/**
 * The bots' protection on one environment, live. Null `state` for a server that can't say, for a
 * device that may not change it, and until the first answer, which `settled` tells apart.
 */
export function useBotProtection(environmentId: EnvironmentId | null) {
  const configs = useServerConfigs();
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const config = environmentId === null ? undefined : configs.get(environmentId);
  const asks = canManage && config?.environment.capabilities.botProtection === true;
  const { data, error, refresh } = useEnvironmentQuery(
    environmentId === null || !asks
      ? null
      : botProtectionEnvironment.state({ environmentId, input: {} }),
  );
  return { state: data, settled: !asks || data !== null || error !== null, error, refresh };
}
