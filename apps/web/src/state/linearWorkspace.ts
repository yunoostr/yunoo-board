import { useAtomValue } from "@effect/atom-react";
import { createLinearWorkspaceEnvironmentAtoms } from "@yunoo/client-runtime/state/linear-workspace";
import { serverFeatureStatus, type ServerFeatureStatus } from "@yunoo/client-runtime/state/runtime";
import type { EnvironmentId, IssueTrackerAccountId, LinearOrganization } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentSummaries } from "./presentation";
import { useEnvironmentQuery, useEnvironmentQuerySelector } from "./query";

export const linearWorkspaceEnvironment =
  createLinearWorkspaceEnvironmentAtoms(connectionAtomRuntime);

/** One connected Linear account, on the environment whose server reads it. */
export interface LinearWorkspaceTarget {
  readonly environmentId: EnvironmentId;
  /** Absent for the tracker's first account. */
  readonly accountId?: IssueTrackerAccountId | undefined;
}

export interface LinearWorkspaceEntry extends LinearWorkspaceTarget {
  readonly organization: LinearOrganization | null;
}

interface LinearWorkspaces {
  readonly workspaces: ReadonlyArray<LinearWorkspaceEntry>;
  /** `ready` once any environment listed its accounts; `unsupported` when every server is too old. */
  readonly status: ServerFeatureStatus;
  /** How many environments are connected; with none, nothing will load. */
  readonly environments: number;
}

const STATUS_RANK: ReadonlyArray<ServerFeatureStatus> = [
  "ready",
  "loading",
  "failed",
  "unsupported",
];

const linearWorkspacesAtom = Atom.make((get): LinearWorkspaces => {
  const workspaces: Array<LinearWorkspaceEntry> = [];
  const organizations = new Set<string>();
  let status: ServerFeatureStatus = "loading";
  const connected = get(environmentSummaries.connectedEnvironmentIdsAtom);
  connected.forEach((environmentId, index) => {
    const result = get(linearWorkspaceEnvironment.workspaces({ environmentId, input: {} }));
    const own = serverFeatureStatus(result);
    if (index === 0 || STATUS_RANK.indexOf(own) < STATUS_RANK.indexOf(status)) status = own;
    if (result._tag !== "Success") return;
    for (const account of result.value.workspaces) {
      // Two environments reading the same workspace show it once.
      const organizationId = account.organization?.id;
      if (organizationId !== undefined && organizations.has(organizationId)) continue;
      if (organizationId !== undefined) organizations.add(organizationId);
      workspaces.push({
        environmentId,
        ...(account.accountId === undefined ? {} : { accountId: account.accountId }),
        organization: account.organization,
      });
    }
  });
  return { workspaces, status, environments: connected.length };
}).pipe(
  Atom.withEquality<LinearWorkspaces>((a, b) => JSON.stringify(a) === JSON.stringify(b)),
  Atom.withLabel("web-linear-workspaces"),
);

/** Every connected Linear workspace of every connected environment. */
export function useLinearWorkspaces(): LinearWorkspaces {
  return useAtomValue(linearWorkspacesAtom);
}

/** The atom of one workspace's copy; one input per account, so each is read once. */
export const linearWorkspaceCopyAtom = (target: LinearWorkspaceTarget) =>
  linearWorkspaceEnvironment.copy({
    environmentId: target.environmentId,
    input: target.accountId === undefined ? {} : { accountId: target.accountId },
  });

/** One workspace and its issues, kept current while the page shows them. */
export function useLinearWorkspaceCopy(target: LinearWorkspaceTarget | null) {
  const atom = target === null ? null : linearWorkspaceCopyAtom(target);
  const query = useEnvironmentQuery(atom);
  const status = useEnvironmentQuerySelector(atom, serverFeatureStatus);
  return { copy: query.data, error: query.error, status };
}

/**
 * The issues Linear lists in a saved view whose filter the client cannot run, asked again
 * whenever the copy changes. Null target or view: nothing is asked.
 */
export function useLinearViewIssues(target: LinearWorkspaceTarget | null, viewId: string | null) {
  const atom =
    target === null || viewId === null
      ? null
      : linearWorkspaceEnvironment.viewIssues({
          environmentId: target.environmentId,
          input: {
            viewId,
            ...(target.accountId === undefined ? {} : { accountId: target.accountId }),
          },
        });
  const query = useEnvironmentQuery(atom);
  return { issueIds: query.data?.issueIds ?? null, error: query.error };
}
