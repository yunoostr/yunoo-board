import type { IssueListFilters } from "@yunoo/client-runtime/issue-list";
import { Atom } from "effect/reactivity";

export { issueSearchQuery, unofferedIssueFilters } from "@yunoo/client-runtime/issue-list";

/** Shared by the list and the sheets that search a tracker for a label or person. */
export const issueListFiltersAtom = Atom.make<IssueListFilters>({
  labels: [],
  assignee: null,
}).pipe(Atom.keepAlive, Atom.withLabel("mobile:issues:list-filters"));

/** The listing the Issues screen opens on; the More list counts the same one. */
export const DEFAULT_ISSUE_LIST_INPUT = { state: "open", involvement: "all", limit: 50 } as const;
