import { useAtomRefresh } from "@effect/atom-react";
import { StackActions, useFocusEffect, useNavigation } from "@react-navigation/native";
import { errorDisplayMessage } from "@yunoo/client-runtime/errors";
import {
  clearSubmittedReview,
  type PendingReviewComment,
} from "@yunoo/client-runtime/pull-request-review-drafts";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { settlePromise, squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import type { PullRequestReviewVerdict } from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg, useGT } from "gt-react-native";
import { useRef, useState } from "react";

import { m as resolveMessage } from "../../i18n/messages";
import { composerPullRequests } from "../../state/pull-requests";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { usePullRequestCompletions } from "./usePullRequestCompletions";
import { pullRequestTarget, type PullRequestParams } from "./usePullRequestDiff";
import { usePullRequestPermissions } from "./usePullRequestPermissions";
import { usePullRequestReviewDraft } from "./usePullRequestReviewDraft";

export type PullRequestReviewParams = PullRequestParams & {
  readonly mode: "review" | "comment";
  /** The head the opening screen showed; this sheet's own read can run ahead of it. */
  readonly reviewedHeadSha?: string | undefined;
};

function useActionSubmission(params: PullRequestParams) {
  const navigation = useNavigation();
  const gt = useGT();
  const refreshDetail = useAtomRefresh(composerPullRequests.detail(pullRequestTarget(params)));
  const refreshActivity = useAtomRefresh(composerPullRequests.activity(pullRequestTarget(params)));
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (operation: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    const result = await settlePromise(async () => {
      await operation();
      refreshDetail();
      refreshActivity();
      if (navigation.isFocused()) navigation.goBack();
    });
    pending.current = false;
    setBusy(false);
    if (AsyncResult.isFailure(result)) {
      const cause = squashAtomCommandFailure(result);
      setError(
        cause instanceof Error
          ? (errorDisplayMessage(cause, resolveMessage) ?? cause.message)
          : gt`The provider could not complete this action. Try again.`,
      );
    }
  };
  return { busy, error, submit };
}

const VERDICTS = [
  { value: "comment", title: msg({ context: "review verdict" })`Comment` },
  { value: "approve", title: msg({ context: "review verdict" })`Approve` },
  {
    value: "request-changes",
    title: msg("Request changes"),
  },
] as const;

/** The review or the comment being written on a pull request, and what sends it. */
export function usePullRequestReviewForm(params: PullRequestReviewParams) {
  const gt = useGT();
  const navigation = useNavigation();
  const target = pullRequestTarget(params);
  const result = useEnvironmentQuery(composerPullRequests.detail(target));
  const { refresh: refreshDetail } = result;
  useFocusEffect(refreshDetail);
  const permissions = usePullRequestPermissions(params, result.data);
  const submission = useActionSubmission(params);
  const review = useAtomCommand(composerPullRequests.submitReview, { reportFailure: false });
  const comment = useAtomCommand(composerPullRequests.comment, { reportFailure: false });
  const store = usePullRequestReviewDraft(params);
  const body = params.mode === "review" ? store.draft.summary : store.draft.comment;
  const setBody = (body: string) =>
    store.update((draft) => ({
      ...draft,
      ...(params.mode === "review" ? { summary: body } : { comment: body }),
    }));
  const completions = usePullRequestCompletions({
    environmentId: params.environmentId,
    projectId: params.projectId,
    value: body,
    onChangeValue: setBody,
    support: result.data?.capabilities ?? null,
  });
  const reviewedHeadSha = params.reviewedHeadSha ?? result.data?.headSha;
  const stale = store.draft.comments.some((comment) => comment.headSha !== result.data?.headSha);
  const offered = VERDICTS.filter((option) => permissions.verdicts.includes(option.value));
  const reviewing = params.mode === "review";
  const canSubmitComments = !store.draft.comments.length || permissions.canInlineComment;
  // Forgejo requires a summary when requesting changes, even with inline comments.
  const summaryRequired = (verdict: PullRequestReviewVerdict | undefined) =>
    verdict !== undefined && result.data
      ? sourceControlClients.get(result.data.provider).reviewSummaryRequired(verdict)
      : false;
  const canSubmit = (verdict: PullRequestReviewVerdict | undefined) =>
    store.ready &&
    (!reviewing || (!stale && canSubmitComments)) &&
    (reviewing
      ? verdict !== undefined &&
        (summaryRequired(verdict)
          ? body.trim().length > 0
          : verdict === "approve" || body.trim().length > 0 || store.draft.comments.length > 0)
      : permissions.canComment && body.trim().length > 0);
  const perform = (verdict: PullRequestReviewVerdict | undefined) =>
    submission.submit(async () => {
      if (!canSubmit(verdict))
        throw new Error(gt`Add your feedback and check your permissions before submitting.`);
      const submitted = store.draft;
      const response =
        reviewing && verdict
          ? await review({
              ...target,
              input: {
                ...target.input,
                ...(reviewedHeadSha ? { expectedHeadSha: reviewedHeadSha } : {}),
                verdict,
                body,
                comments: submitted.comments.map(
                  ({ id: _id, headSha: _sha, code: _code, ...comment }) => comment,
                ),
              },
            })
          : await comment({ ...target, input: { ...target.input, body } });
      if (response._tag === "Failure") throw squashAtomCommandFailure(response);
      store.update((current) =>
        reviewing
          ? clearSubmittedReview(current, submitted)
          : { ...current, comment: current.comment === submitted.comment ? "" : current.comment },
      );
      await store.flush();
    });
  /** Opens a comment that waits to be sent: to edit it, or to give it a line that still exists. */
  const openDraft = (draft: PendingReviewComment) =>
    navigation.dispatch(
      draft.headSha !== result.data?.headSha
        ? StackActions.replace("PullRequestFile", {
            ...params,
            path: draft.path,
            replacingDraftId: draft.id,
          })
        : StackActions.replace("PullRequestInlineComment", {
            ...params,
            ...draft,
            draftId: draft.id,
          }),
    );
  return {
    reviewing,
    body,
    setBody,
    completions,
    offered,
    drafts: store.draft.comments,
    ready: store.ready,
    reviewedHeadSha,
    headSha: result.data?.headSha,
    provider: result.data?.provider,
    state: result.data?.state,
    stale,
    canSubmitComments,
    summaryRequired,
    canSubmit: (verdict: PullRequestReviewVerdict | undefined) =>
      canSubmit(verdict) && !result.isPending && result.error === null,
    busy: submission.busy,
    error: submission.error ?? result.error ?? store.error,
    perform,
    openDraft,
  };
}
