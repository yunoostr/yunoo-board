import {
  hostConnection,
  isHostService,
  type ServiceConnection,
  trackerConnection,
} from "@yunoo/client-runtime/automation-services";
import type { EnvironmentId, WorkflowStepFailure } from "@yunoo/contracts";
import { useState } from "react";

import { LIVE_REFRESH_MIN_INTERVAL_MS, useLiveRefresh } from "~/hooks/useLiveRefresh";
import { issueTrackerEnvironment } from "~/state/issueTrackers";
import { useEnvironmentQuery } from "~/state/query";
import { sourceControlEnvironment } from "~/state/sourceControl";
import {
  issueTrackerSettingsId,
  sourceControlHostSettingsSearchId,
} from "../settings/settingsSearch";

export type { ServiceConnection };

/**
 * Whether the account a step was turned down for works now; asked only for that failure. `pause` is
 * which stop of the run it is: each asks anew.
 */
export function useServiceConnection(
  environmentId: EnvironmentId,
  failure: WorkflowStepFailure | undefined,
  pause: number,
): ServiceConnection {
  const service = failure?.code === "disconnected" ? failure.service : undefined;
  const host = service !== undefined && isHostService(service);
  const target = { environmentId, input: {} };
  const trackers = useEnvironmentQuery(
    service === undefined || host ? null : issueTrackerEnvironment.connections(target),
  );
  const hosts = useEnvironmentQuery(host ? sourceControlEnvironment.discovery(target) : null);
  const query = host ? hosts : trackers;
  const [stopped, setStopped] = useState(() => ({ pause, seenAt: Date.now() }));
  if (stopped.pause !== pause) setStopped(() => ({ pause, seenAt: Date.now() }));
  // An account connected outside the app says nothing here: coming back to the window asks again.
  useLiveRefresh(query.isPending ? null : query.refresh, {
    enabled: service !== undefined,
    key: `automation-service:${environmentId}:${service ?? ""}`,
    intervalMs: null,
    refreshOnShow: true,
  });
  if (service === undefined) return "unknown";
  // What was read before may be from before the account was lost.
  if (query.dataUpdatedAt < stopped.seenAt - LIVE_REFRESH_MIN_INTERVAL_MS) {
    return query.error === null ? "checking" : "unknown";
  }
  return hosts.data !== null
    ? hostConnection(hosts.data, service)
    : trackers.data !== null
      ? trackerConnection(trackers.data, service, failure?.project)
      : "unknown";
}

/** Whether each service answers now, by its kind; asked again on coming back to the window. */
export function useServiceConnections(
  environmentId: EnvironmentId,
  used: ReadonlyArray<{ readonly service: string; readonly project: string }>,
): ReadonlyArray<ServiceConnection> {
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
  const isPending = trackers.isPending || hosts.isPending;
  const refresh = () => {
    trackers.refresh();
    hosts.refresh();
  };
  useLiveRefresh(isPending ? null : refresh, {
    enabled: used.length > 0,
    key: `automation-services:${environmentId}`,
    intervalMs: null,
    refreshOnShow: true,
  });
  return used.map(({ service, project }) => {
    const { data, error } = isHostService(service) ? hosts : trackers;
    if (data === null) return error === null ? "checking" : "unknown";
    return "sourceControlProviders" in data
      ? hostConnection(data, service)
      : trackerConnection(data, service, project);
  });
}

/** Where the settings connect this service. */
export const connectionSettings = (environmentId: EnvironmentId, service: string | undefined) =>
  ({
    to: "/settings/source-control",
    search: { machine: environmentId },
    hash:
      service === undefined
        ? "issue-trackers"
        : isHostService(service)
          ? sourceControlHostSettingsSearchId(service)
          : issueTrackerSettingsId(service),
  }) as const;
