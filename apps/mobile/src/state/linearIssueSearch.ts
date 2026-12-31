import {
  LINEAR_SEARCH_QUERY_MAX_LENGTH,
  type EnvironmentId,
  type LinearIssueSearchResult,
} from "@yunoo/contracts";
import { rankLinearIssue } from "@yunoo/shared/linearIssueSearch";
import { useState } from "react";

import { linearWorkspaceEnvironment } from "./linear";
import { useDebouncedValue } from "./queries";
import { useEnvironmentQuery } from "./query";

/** The most Linear issues "#" lists, so the pull requests below stay in reach. */
const SEARCH_LIMIT = 5;
/** As long as the pull requests of the same menu wait between two letters. */
const SEARCH_DEBOUNCE_MS = 180;
/** How long the rest of the list waits for Linear's first answer, to show with it. */
const FIRST_ANSWER_WAIT_MS = 800;

const NO_ISSUES: LinearIssueSearchResult = { hasCopy: false, isReading: false, issues: [] };

export interface LinearIssueSearch extends LinearIssueSearchResult {
  readonly isPending: boolean;
  /** The first answer is about to come: a list shown now would move under the finger. */
  readonly holdsList: boolean;
}

/**
 * The Linear issues that answer a "#" query, from the server's stored copies; none for a null
 * query, or from a server that cannot search them. Until the server answers a new letter, the last
 * issues that still fit stay listed.
 */
export function useLinearIssueSearch(
  environmentId: EnvironmentId | null,
  query: string | null,
): LinearIssueSearch {
  const asked =
    environmentId !== null && query !== null && query.length <= LINEAR_SEARCH_QUERY_MAX_LENGTH;
  const isSettled = useDebouncedValue(query, SEARCH_DEBOUNCE_MS) === query || query === "";
  const { data, error, isPending } = useEnvironmentQuery(
    asked && isSettled
      ? linearWorkspaceEnvironment.issueSearch({
          environmentId,
          input: { query, limit: SEARCH_LIMIT },
        })
      : null,
  );
  const [last, setLast] = useState<{
    readonly environmentId: EnvironmentId;
    /** Null from a server that refused, whose list no longer waits. */
    readonly data: LinearIssueSearchResult | null;
  } | null>(null);
  const hasAnswered = data !== null || error !== null;
  if (
    environmentId !== null &&
    hasAnswered &&
    (last?.environmentId !== environmentId || last.data !== data)
  ) {
    setLast({ environmentId, data });
  }

  const isWaiting = asked && data === null && (isPending || !isSettled);
  const answered = last !== null && last.environmentId === environmentId ? last : null;
  const known = answered?.data ?? null;
  const isFirst = isWaiting && answered === null;
  const waitedLong = useDebouncedValue(isFirst, FIRST_ANSWER_WAIT_MS);

  const result =
    !asked || (data === null && !isWaiting)
      ? NO_ISSUES
      : (data ??
        (known === null
          ? NO_ISSUES
          : {
              ...known,
              issues: known.issues.filter((issue) => rankLinearIssue(issue, query) !== null),
            }));
  return {
    ...result,
    isPending: asked && (isPending || isWaiting),
    holdsList: isFirst && !waitedLong,
  };
}
