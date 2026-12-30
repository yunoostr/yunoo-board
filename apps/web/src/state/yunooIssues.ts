import { useAtomValue } from "@effect/atom-react";
import { createYunooIssueEnvironmentAtoms } from "@yunoo/client-runtime/state/yunooIssues";
import type { EnvironmentId, YunooIssue, YunooIssueId } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentYunooIssue } from "@yunoo/client-runtime/yunoo-issues";
import type { EnvironmentYunooIssueView } from "../components/yunooIssues/yunooIssues.logic";
import { connectionAtomRuntime } from "../connection/runtime";
import { environmentSummaries } from "./presentation";
import { environmentQueryDataAtom, useEnvironmentQuery } from "./query";

export const yunooIssueEnvironment = createYunooIssueEnvironmentAtoms(connectionAtomRuntime);

interface EnvironmentYunooIssues {
  readonly issues: ReadonlyArray<EnvironmentYunooIssue>;
  readonly views: ReadonlyArray<EnvironmentYunooIssueView>;
  /** True once each connected environment has answered, with its list or an error. */
  readonly loaded: boolean;
  /** The connected environments that have answered. */
  readonly answered: ReadonlyArray<EnvironmentId>;
}

const sameEnvironmentYunooIssues = (a: EnvironmentYunooIssues, b: EnvironmentYunooIssues) =>
  a.loaded === b.loaded &&
  a.answered.length === b.answered.length &&
  a.answered.every((id, index) => id === b.answered[index]) &&
  a.issues.length === b.issues.length &&
  a.issues.every((issue, index) => issue === b.issues[index]) &&
  a.views.length === b.views.length &&
  a.views.every(
    (entry, index) =>
      entry.environmentId === b.views[index]?.environmentId && entry.view === b.views[index]?.view,
  );

// The server keeps an issue's object until it changes: its tagged copy lives as long, so a list
// that did not change brings no new render.
const withEnvironment = new WeakMap<YunooIssue, EnvironmentYunooIssue>();
function tagIssue(environmentId: EnvironmentId, issue: YunooIssue): EnvironmentYunooIssue {
  const known = withEnvironment.get(issue);
  if (known !== undefined) return known;
  const tagged = { ...issue, environmentId };
  withEnvironment.set(issue, tagged);
  return tagged;
}

const environmentYunooIssuesAtom = Atom.make((get): EnvironmentYunooIssues => {
  const connected = get(environmentSummaries.connectedEnvironmentIdsAtom);
  const issues: Array<EnvironmentYunooIssue> = [];
  const views: Array<EnvironmentYunooIssueView> = [];
  const answered: Array<EnvironmentId> = [];
  for (const environmentId of connected) {
    const list = yunooIssueEnvironment.list({ environmentId, input: {} });
    const state = get(environmentQueryDataAtom(list));
    if (state !== null) {
      for (const issue of state.issues) issues.push(tagIssue(environmentId, issue));
      for (const view of state.views) views.push({ environmentId, view });
    }
    if (state !== null || get(list)._tag !== "Initial") answered.push(environmentId);
  }
  return {
    issues,
    views,
    loaded: connected.length > 0 && answered.length === connected.length,
    answered,
  };
}).pipe(
  Atom.withEquality<EnvironmentYunooIssues>(sameEnvironmentYunooIssues),
  Atom.withLabel("web-environment-yunoo-issues"),
);

/**
 * The issues and saved views of every connected environment, each with its environment, in the
 * order of the environments then newest first.
 */
export function useEnvironmentYunooIssues(): EnvironmentYunooIssues {
  return useAtomValue(environmentYunooIssuesAtom);
}

/** The issue with its comments and activity, read from the environment that keeps it. */
export function useYunooIssueDetail(environmentId: EnvironmentId, id: YunooIssueId) {
  return useEnvironmentQuery(yunooIssueEnvironment.detail({ environmentId, input: { id } }));
}
