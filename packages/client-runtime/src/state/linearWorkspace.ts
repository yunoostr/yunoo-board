import {
  type LinearIssue,
  type LinearSyncStatus,
  type LinearWorkspace,
  type LinearWorkspaceEvent,
  WS_METHODS,
} from "@yunoo/contracts";
import * as Stream from "effect/Stream";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** The client's copy of one Linear workspace, built from `linear.subscribeWorkspace`. */
export interface LinearWorkspaceCopy {
  readonly workspace: LinearWorkspace;
  readonly issues: ReadonlyArray<LinearIssue>;
  readonly status: LinearSyncStatus | null;
}

/** Applies one event; changes before the first snapshot have nothing to apply to. */
export function applyLinearWorkspaceEvent(
  copy: LinearWorkspaceCopy | null,
  event: LinearWorkspaceEvent,
): LinearWorkspaceCopy | null {
  if (event.type === "snapshot") {
    return { workspace: event.workspace, issues: event.issues, status: copy?.status ?? null };
  }
  if (copy === null) return null;
  switch (event.type) {
    case "workspace":
      return { ...copy, workspace: event.workspace };
    case "status":
      return { ...copy, status: event.status };
    case "upserted": {
      const changed = new Map(event.issues.map((issue) => [issue.id, issue]));
      return {
        ...copy,
        issues: [...copy.issues.filter((issue) => !changed.has(issue.id)), ...changed.values()],
      };
    }
    case "removed": {
      const removed = new Set(event.issueIds);
      return { ...copy, issues: copy.issues.filter((issue) => !removed.has(issue.id)) };
    }
  }
}

export function createLinearWorkspaceEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  /** One account's workspace and issues, kept current while subscribed. */
  const copy = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:linear:workspace",
    tag: WS_METHODS.linearSubscribeWorkspace,
    transform: (events) =>
      events.pipe(
        Stream.scan((): LinearWorkspaceCopy | null => null, applyLinearWorkspaceEvent),
        // The seed, and anything before the snapshot, is not a copy.
        Stream.filter((copy): copy is LinearWorkspaceCopy => copy !== null),
      ),
  });
  return {
    /** The connected Linear accounts and the workspace each reaches. */
    workspaces: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:linear:workspaces",
      tag: WS_METHODS.linearListWorkspaces,
    }),
    copy,
    /**
     * The issues Linear lists in a view the client cannot filter itself, asked again whenever
     * the account's copy changes, so the list follows the copy.
     */
    viewIssues: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:linear:view-issues",
      tag: WS_METHODS.linearViewIssues,
      refreshTrigger: ({ environmentId, input }) =>
        copy({
          environmentId,
          input: input.accountId === undefined ? {} : { accountId: input.accountId },
        }),
    }),
  };
}
