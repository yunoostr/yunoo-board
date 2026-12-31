import {
  LINEAR_SEARCH_QUERY_MAX_LENGTH,
  type EnvironmentId,
  type LinearIssueSearchResult,
} from "@yunoo/contracts";
import { rankLinearIssue } from "@yunoo/shared/linearIssueSearch";
import { useEffect, useState } from "react";

import { linearWorkspaceEnvironment } from "./linear";
import { useDebouncedValue } from "./queries";
import { useEnvironmentQuery } from "./query";

/** The most Linear issues "#" lists, so the pull requests below stay in reach. */
const SEARCH_LIMIT = 5;
/** As long as the pull requests of the same menu wait between two letters. */
const SEARCH_DEBOUNCE_MS = 180;
/** How long the rest of the list waits for Linear's first answer, to show with it. */
const FIRST_ANSWER_WAIT_MS = 800;
/** A finger already on its way when rows move lands on another one. */
const LANDING_MS = 400;

const NO_ISSUES: LinearIssueSearchResult = { hasCopy: false, isReading: false, issues: [] };

export interface LinearIssueSearch extends LinearIssueSearchResult {
  readonly isPending: boolean;
  /** The first answer is about to come: a list shown now would move under the finger. */
  readonly holdsList: boolean;
  /** Issues that came late have just moved the list. */
  readonly hasJustLanded: boolean;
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
  const { data, isPending } = useEnvironmentQuery(
    asked && isSettled
      ? linearWorkspaceEnvironment.issueSearch({
          environmentId,
          input: { query, limit: SEARCH_LIMIT },
        })
      : null,
  );
  const [last, setLast] = useState<{
    readonly environmentId: EnvironmentId;
    readonly data: LinearIssueSearchResult;
  } | null>(null);
  if (environmentId !== null && data !== null && last?.data !== data) {
    setLast({ environmentId, data });
  }

  const isWaiting = asked && data === null && (isPending || !isSettled);
  const known = last !== null && last.environmentId === environmentId ? last.data : null;
  const isFirst = isWaiting && known === null;
  const waitedLong = useDebouncedValue(isFirst, FIRST_ANSWER_WAIT_MS);
  const isLate = (isFirst && waitedLong) || (asked && data?.isReading === true);
  const [isLanding, setIsLanding] = useState(false);
  if (isLate && !isLanding) setIsLanding(true);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- timer that ends the landing once the late answer is there
  useEffect(() => {
    if (isLate || !isLanding) return;
    const timer = setTimeout(() => setIsLanding(false), LANDING_MS);
    return () => clearTimeout(timer);
  }, [isLate, isLanding]);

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
    hasJustLanded: isLanding && !isLate && result.issues.length > 0,
  };
}
