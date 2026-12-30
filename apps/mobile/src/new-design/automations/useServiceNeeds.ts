import {
  hostConnection,
  isHostService,
  type ServiceConnection,
  servicesOf,
  trackerConnection,
} from "@yunoo/client-runtime/automation-services";
import type { AutomationGraph, AutomationListResult, EnvironmentId } from "@yunoo/contracts";

import { useProjectAt } from "../../features/automations/automationStepText";
import { issueTrackerEnvironment } from "../../state/issueTrackers";
import { useEnvironmentQuery } from "../../state/query";
import { sourceControlEnvironment } from "../../state/sourceControl";
import { useRefreshOnReturn } from "../useRefreshOnReturn";

/** The services an automation goes through, and whether each answers now. */
export function useServiceNeeds(
  environmentId: EnvironmentId,
  graph: AutomationGraph,
  services: AutomationListResult["services"],
) {
  const projectAt = useProjectAt(environmentId);
  const used = servicesOf(
    graph,
    (project) => services?.[projectAt(project)?.id ?? ""] ?? services?.[project ?? ""],
    projectAt,
  );
  const target = { environmentId, input: {} };
  const trackers = useEnvironmentQuery(
    used.some(({ service }) => !isHostService(service))
      ? issueTrackerEnvironment.connections(target)
      : null,
  );
  const hosts = useEnvironmentQuery(
    used.some(({ service }) => isHostService(service))
      ? sourceControlEnvironment.discovery(target)
      : null,
  );
  useRefreshOnReturn(() => {
    if (used.length === 0) return;
    trackers.refresh();
    hosts.refresh();
  });
  return used.map(({ project, service }) => {
    const isHost = isHostService(service);
    const { error } = isHost ? hosts : trackers;
    const connection: ServiceConnection =
      isHost && hosts.data !== null
        ? hostConnection(hosts.data, service)
        : !isHost && trackers.data !== null
          ? trackerConnection(trackers.data, service, project)
          : error === null
            ? "checking"
            : "unknown";
    return { service, isHost, connection };
  });
}
