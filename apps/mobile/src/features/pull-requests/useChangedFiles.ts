import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";

import { composerPullRequests } from "../../state/pull-requests";
import { useEnvironmentQuery } from "../../state/query";
import {
  pullRequestTarget,
  usePullRequestDiff,
  type PullRequestDiffParams,
} from "./usePullRequestDiff";
import { usePullRequestFileFilter } from "./usePullRequestFileFilter";
import { usePullRequestFilesViewed } from "./usePullRequestFilesViewed";
import { usePullRequestReviewDraft } from "./usePullRequestReviewDraft";

/** The changed files of a pull request or of one commit, filtered as the person chose. */
export function useChangedFiles(params: PullRequestDiffParams) {
  const detail = useEnvironmentQuery(composerPullRequests.detail(pullRequestTarget(params)));
  // A commit's diff is part of the pull request, so the PR's file counts and viewed state don't apply.
  const pr = params.commit ? null : detail.data;
  const terminology = sourceControlClients.get(
    (detail.data ?? params.initialSummary)?.provider,
  ).changeRequest;
  const diff = usePullRequestDiff(params, terminology);
  const viewed = usePullRequestFilesViewed(params, pr);
  const reviewDraft = usePullRequestReviewDraft(params);
  const filter = usePullRequestFileFilter(
    diff.parsed,
    viewed,
    undefined,
    reviewDraft.draft.comments.map((comment) => comment.path),
  );
  const parsed = filter.parsed;
  return {
    diff,
    filter,
    viewed,
    pr,
    terminology,
    parsed,
    loading: diff.isPending && parsed.kind === "empty" && !diff.error,
  };
}

export type ChangedFiles = ReturnType<typeof useChangedFiles>;
