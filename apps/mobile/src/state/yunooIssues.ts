import { useAtomValue } from "@effect/atom-react";
import { createYunooIssueEnvironmentAtoms } from "@yunoo/client-runtime/state/yunooIssues";
import type { EnvironmentYunooIssue } from "@yunoo/client-runtime/yunoo-issues";
import type { EnvironmentId, YunooIssue } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { connectedEnvironmentIdsAtom } from "./presentation";

export const yunooIssueEnvironment = createYunooIssueEnvironmentAtoms(connectionAtomRuntime);

interface EnvironmentYunooIssues {
  readonly issues: ReadonlyArray<EnvironmentYunooIssue>;
  /** The connected environments that keep issues; an older server refuses the question. */
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
}

const sameList = <Item>(left: ReadonlyArray<Item>, right: ReadonlyArray<Item>) =>
  left.length === right.length && left.every((item, index) => item === right[index]);

// An issue keeps its object until it changes; so does its copy, and the row it draws.
const withEnvironment = new WeakMap<YunooIssue, EnvironmentYunooIssue>();
function tagIssue(environmentId: EnvironmentId, issue: YunooIssue): EnvironmentYunooIssue {
  const known = withEnvironment.get(issue);
  if (known !== undefined) return known;
  const tagged = { ...issue, environmentId };
  withEnvironment.set(issue, tagged);
  return tagged;
}

const environmentYunooIssuesAtom = Atom.make((get): EnvironmentYunooIssues => {
  const issues: EnvironmentYunooIssue[] = [];
  const environmentIds: EnvironmentId[] = [];
  for (const environmentId of get(connectedEnvironmentIdsAtom)) {
    const state = AsyncResult.getOrElse(
      get(yunooIssueEnvironment.list({ environmentId, input: {} })),
      () => null,
    );
    if (state === null) continue;
    environmentIds.push(environmentId);
    for (const issue of state.issues) issues.push(tagIssue(environmentId, issue));
  }
  return { issues, environmentIds };
}).pipe(
  Atom.withEquality<EnvironmentYunooIssues>(
    (left, right) =>
      sameList(left.issues, right.issues) && sameList(left.environmentIds, right.environmentIds),
  ),
  Atom.withLabel("mobile-environment-yunoo-issues"),
);

/** The issues Yunoo keeps on every connected environment. */
export const useEnvironmentYunooIssues = () => useAtomValue(environmentYunooIssuesAtom);
