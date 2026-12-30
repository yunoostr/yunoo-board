import {
  type AutomationGraph,
  type AutomationProjectServices,
  type IssueTrackerConnectionList,
  ProjectId,
  type SourceControlDiscoveryResult,
} from "@yunoo/contracts";

import { sourceControlClients } from "./sourceControlClients.ts";
import { issueTrackerBindings } from "./state/issueTrackers.ts";

/** `unknown` when it could not be checked. */
export type ServiceConnection = "checking" | "connected" | "disconnected" | "unknown";

export const isHostService = (service: string) => sourceControlClients.find(service) !== undefined;

/** The account the project reads the tracker through, or its first one. */
export const trackerConnection = (
  list: IssueTrackerConnectionList,
  service: string,
  project: string | undefined,
): ServiceConnection => {
  const rows = [...list.trackers, ...(list.accounts ?? [])].filter(
    (each) => each.tracker === service,
  );
  const binding =
    project === undefined ? undefined : issueTrackerBindings(list)[ProjectId.make(project)];
  const row =
    rows.find((each) => binding?.tracker === service && each.accountId === binding.accountId) ??
    rows[0];
  if (row === undefined) return "unknown";
  return row.connected && row.account !== null ? "connected" : "disconnected";
};

export const hostConnection = (
  result: SourceControlDiscoveryResult,
  service: string,
): ServiceConnection => {
  const host = result.sourceControlProviders.find((each) => each.kind === service);
  if (host === undefined || (host.status === "available" && host.auth.status === "unknown")) {
    return "unknown";
  }
  return host.status === "available" && host.auth.status === "authenticated"
    ? "connected"
    : "disconnected";
};

export interface UsedService {
  readonly service: string;
  /** One that uses it. */
  readonly project: string;
}

/** The services its start and its steps go through, once each, with a project that uses each. */
export const servicesOf = (
  graph: AutomationGraph,
  servicesAt: (project: string | undefined) => AutomationProjectServices[string] | undefined,
  projectAt: (project: string | undefined) => { readonly id: string } | undefined,
): ReadonlyArray<UsedService> => {
  const used = new Map<string, string>();
  const add = (named: string | undefined, kind: "issues" | "pullRequests") => {
    const project = projectAt(named)?.id ?? named;
    const service = servicesAt(named)?.[kind];
    if (project !== undefined && service !== undefined && service !== null && !used.has(service)) {
      used.set(service, project);
    }
  };
  const { trigger } = graph;
  if (trigger?.type === "issueOpened" || trigger?.type === "issueChanged") {
    add(trigger.project, "issues");
  }
  if (trigger?.type === "pullRequestOpened") add(trigger.project, "pullRequests");
  for (const step of graph.steps) {
    if (step.type === "issue") add(step.project, "issues");
    if (step.type === "pullRequest") add(step.project, "pullRequests");
  }
  return [...used].map(([service, project]) => ({ service, project }));
};
