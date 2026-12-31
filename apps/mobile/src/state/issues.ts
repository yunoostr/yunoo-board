import {
  createIssueEnvironmentAtoms,
  createMergedIssueCandidatesAtoms,
  createMergedIssueListAtoms,
  type IssueCandidatesTarget,
  type IssueListTarget,
} from "@yunoo/client-runtime/state/issues";
import { useAtomValue } from "@effect/atom-react";
import { threadIssueKeyOf, type EnvironmentId } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "./atom-registry";
import { formatEnvironmentQueryError } from "./query";
import { environmentThreadShells } from "./threads";

export const issueEnvironment = createIssueEnvironmentAtoms(connectionAtomRuntime);

/** Titles of the issues that threads link, as each saved it. It asks no tracker. */
export const linkedIssueTitlesAtom = Atom.make((get): ReadonlyMap<string, string> => {
  const titles = new Map<string, string>();
  for (const thread of get(environmentThreadShells.quietThreadShellsAtom)) {
    for (const link of thread.issues ?? []) {
      titles.set(`${thread.environmentId}:${threadIssueKeyOf(link)}`, link.title);
    }
  }
  return titles;
}).pipe(Atom.withLabel("mobile:linked-issue-titles"));

const mergedIssueLists = createMergedIssueListAtoms(issueEnvironment, formatEnvironmentQueryError);

/** One listing read across every environment asked. */
export function useIssueList(targets: ReadonlyArray<IssueListTarget>) {
  const list = mergedIssueLists.atom(targets);
  const view = useAtomValue(list);
  return {
    ...view,
    readAnswers: () => appAtomRegistry.get(list).answers,
    refresh: () => mergedIssueLists.refresh(appAtomRegistry, targets, "manual"),
  };
}

/** After a write the list cannot see, such as a new issue filed from a sheet. */
export function refreshIssueLists(environmentId: EnvironmentId) {
  mergedIssueLists.refreshEnvironment(appAtomRegistry, environmentId);
}

const mergedIssueCandidates = createMergedIssueCandidatesAtoms(
  issueEnvironment.candidates,
  formatEnvironmentQueryError,
);

/** The labels and people of every scope a list filter covers; no targets reads nothing. */
export function useIssueFilterCandidates(targets: ReadonlyArray<IssueCandidatesTarget>) {
  return useAtomValue(mergedIssueCandidates.atom(targets));
}

/** Asks again only the scopes that failed; the ones that answered keep their answer. */
export function refreshIssueFilterCandidates(targets: ReadonlyArray<IssueCandidatesTarget>) {
  mergedIssueCandidates.retry(appAtomRegistry, targets);
}
