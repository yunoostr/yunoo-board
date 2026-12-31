import { useAtomValue } from "@effect/atom-react";
import {
  createLinearWorkspaceEnvironmentAtoms,
  type LinearReferenceAnswer,
} from "@yunoo/client-runtime/state/linear-workspace";
import {
  serverFeatureStatus,
  squashAtomCommandFailure,
  type ServerFeatureStatus,
} from "@yunoo/client-runtime/state/runtime";
import {
  LINEAR_SEARCH_QUERY_MAX_LENGTH,
  LinearWorkspaceError,
  type EnvironmentId,
  type IssueTrackerAccountId,
  type LinearIssueChange,
  type LinearIssueSearchResult,
  type LinearOrganization,
  type LinearReference,
} from "@yunoo/contracts";
import { rankLinearIssue } from "@yunoo/shared/linearIssueSearch";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { useState } from "react";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentSummaries } from "./presentation";
import { useEnvironmentQuery, useEnvironmentQueryData, useEnvironmentQuerySelector } from "./query";
import { useDebouncedValue } from "./queries";
import { useAtomCommand } from "./use-atom-command";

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

/** What the server's copies say of a Linear link; null until they answer, or when they cannot. */
export function useLinearReference(
  environmentId: EnvironmentId | null,
  reference: LinearReference,
): LinearReferenceAnswer | null {
  return useEnvironmentQueryData(
    environmentId === null
      ? null
      : linearWorkspaceEnvironment.reference({ environmentId, input: reference }),
  );
}

/** The most Linear issues "#" lists, so the pull requests below stay in sight. */
const LINEAR_SEARCH_LIMIT = 5;
/** As long as the pull requests of the same menu wait between two letters. */
const LINEAR_SEARCH_DEBOUNCE_MS = 180;

const NO_LINEAR_ISSUES: LinearIssueSearchResult = { hasCopy: false, isReading: false, issues: [] };

/**
 * The Linear issues that answer a "#" query, from the server's stored copies; none for a null
 * query. Until the server answers a new letter, the last issues that still fit stay listed.
 */
export function useLinearIssueSearch(
  environmentId: EnvironmentId,
  query: string | null,
): LinearIssueSearchResult & { readonly isPending: boolean } {
  const asked = query !== null && query.length <= LINEAR_SEARCH_QUERY_MAX_LENGTH;
  const settled = useDebouncedValue(query, LINEAR_SEARCH_DEBOUNCE_MS) === query || query === "";
  const { data, isPending } = useEnvironmentQuery(
    asked && settled
      ? linearWorkspaceEnvironment.issueSearch({
          environmentId,
          input: { query, limit: LINEAR_SEARCH_LIMIT },
        })
      : null,
  );
  const [last, setLast] = useState<{
    readonly environmentId: EnvironmentId;
    readonly data: LinearIssueSearchResult;
  } | null>(null);
  if (data !== null && last?.data !== data) setLast({ environmentId, data });
  if (!asked) return { ...NO_LINEAR_ISSUES, isPending: false };
  if (data !== null) return { ...data, isPending };
  const isWaiting = isPending || !settled;
  if (!isWaiting || last?.environmentId !== environmentId) {
    return { ...NO_LINEAR_ISSUES, isPending: isWaiting };
  }
  return {
    ...last.data,
    issues: last.data.issues.filter((issue) => rankLinearIssue(issue, query) !== null),
    isPending: true,
  };
}

/**
 * Changes one issue or several of a workspace. The copy shows the change through its own events.
 * `error` is null once Linear took it; else Linear's reason, empty when it gave none, and the
 * copy is back as it was. `sent` is false when the server refused before asking Linear.
 */
const isLinearError = Schema.is(LinearWorkspaceError);

export function useLinearIssueWrite(target: LinearWorkspaceTarget) {
  const run = useAtomCommand(linearWorkspaceEnvironment.updateIssues, { reportFailure: false });
  const allowed = useAtomValue(
    linearWorkspaceEnvironment.updateIssues.permissionAtom(target.environmentId),
  );
  const write = async (
    issueIds: ReadonlyArray<string>,
    change: LinearIssueChange,
  ): Promise<{ readonly error: string | null; readonly sent: boolean }> => {
    const [first, ...rest] = issueIds;
    if (first === undefined) return { error: null, sent: false };
    const result = await run({
      environmentId: target.environmentId,
      input: {
        ...(target.accountId === undefined ? {} : { accountId: target.accountId }),
        issueIds: [first, ...rest],
        change,
      },
    });
    if (result._tag !== "Failure") return { error: null, sent: true };
    const failure = squashAtomCommandFailure(result);
    if (!isLinearError(failure)) return { error: "", sent: true };
    return {
      error: failure.detail,
      sent: failure.reason !== "invalid" && failure.reason !== "not-connected",
    };
  };
  return { allowed, write };
}
