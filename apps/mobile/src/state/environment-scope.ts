import { useMemo } from "react";

import { homeListFilterEnvironments } from "../features/home/home-list-filter-menu";
import { useHomeListOptions } from "../features/home/home-list-options";
import { useWorkspaceState } from "./workspace";

/**
 * The environment the Bots tab shows, or null for all of them. The choice is saved, and falls
 * back to all once its environment is gone. The enabled environments come in display order.
 */
export function useEnvironmentScope() {
  const { environments: workspaceEnvironments } = useWorkspaceState();
  const environments = homeListFilterEnvironments(workspaceEnvironments);
  const availableIds = useMemo(
    () => new Set(environments.map((environment) => environment.environmentId)),
    [environments],
  );
  const { options, setSelectedEnvironmentId } = useHomeListOptions(availableIds);
  return {
    environments,
    environmentId: options.selectedEnvironmentId,
    select: setSelectedEnvironmentId,
  } as const;
}
