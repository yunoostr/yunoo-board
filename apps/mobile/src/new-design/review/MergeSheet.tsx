import type { PullRequestActivity, PullRequestDetail } from "@yunoo/contracts";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { MERGE_METHODS } from "../../features/pull-requests/pullRequestActions";
import {
  pullRequestChecksSummary,
  pullRequestReviewSummary,
} from "../../features/pull-requests/pullRequestStatus";
import type {
  MergeAction,
  usePullRequestMerge,
} from "../../features/pull-requests/usePullRequestMerge";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdPill } from "../NdPill";
import { NdRow } from "../NdRow";
import { NdSheet } from "../NdSheet";
import { NdText } from "../NdText";
import { openRemarks } from "./remarks";

type Merge = ReturnType<typeof usePullRequestMerge>;

/** What the merge would leave behind, or that nothing is left. One sentence each. */
function usePointsBeforeMerge(props: {
  readonly pr: PullRequestDetail;
  readonly activity: PullRequestActivity | null;
  readonly activityError: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const { pr, activity } = props;
  const remarks = openRemarks(activity).length;
  const reviews = pullRequestReviewSummary(pr, activity, m);
  const refused = reviews.reviews.some((review) => review.reviewState === "CHANGES_REQUESTED");
  const approved = reviews.reviews.some(
    (review) => review.reviewState === "APPROVED" && !review.outdated,
  );
  const checks = pullRequestChecksSummary(pr, m);
  const passed = checks.icon === "checkmark.circle";
  const open = [
    activity === null
      ? props.activityError === null
        ? gt`The remarks are still loading.`
        : gt`The remarks could not be read.`
      : null,
    remarks > 0
      ? gt`${plural(
          { count: remarks },
          {
            one: part`${{ count: remarks }} remark is not settled.`,
            other: part`${{ count: remarks }} remarks are not settled.`,
          },
        )}`
      : null,
    refused ? `${reviews.title} · ${reviews.count}` : null,
    pr.checks.length > 0 && !passed ? checks.label : null,
  ].filter((point) => point !== null);
  const done = [approved && !refused ? reviews.title : null, passed ? checks.title : null].filter(
    (point) => point !== null,
  );
  return { open, done };
}

type Step = "merge" | "auto" | "method";

interface Session {
  readonly open: boolean;
  readonly step: Step;
  readonly headSha: string | undefined;
  readonly layers: NonNullable<Merge["scope"]>["heads"] | null;
}

/**
 * Asks before merging, now or once the host allows it. It says which head goes where and how, and
 * what is still open. The merge itself starts once the sheet is gone, so a second touch finds
 * nothing to press.
 */
export function MergeSheet(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onClosed: () => void;
  /** Closes the sheet, then runs `then`. */
  readonly onLeave: (then: () => void) => void;
  readonly pr: PullRequestDetail;
  readonly merge: Merge;
  readonly activity: PullRequestActivity | null;
  readonly activityError: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const { open, pr, merge } = props;
  const first: Step = merge.canMerge && merge.status === null ? "merge" : "auto";
  // The heads it was opened on: what the person read is what is merged.
  const opened = (): Session => ({
    open,
    step: first,
    headSha: pr.headSha,
    layers: merge.scope?.heads ?? null,
  });
  const [session, setSession] = useState(opened);
  if (open !== session.open) setSession(open ? opened() : (current) => ({ ...current, open }));
  const [methodFor, setMethodFor] = useState<Step>("merge");
  const { step, headSha, layers } = session;
  const moved =
    pr.headSha !== headSha ||
    (layers !== null &&
      layers.some(
        (seen) =>
          merge.scope?.heads.find((layer) => layer.number === seen.number)?.headSha !==
          seen.headSha,
      ));
  const goTo = (next: Step) => setSession((current) => ({ ...current, step: next }));
  const points = usePointsBeforeMerge(props);

  const action: MergeAction = step === "auto" ? merge.autoAction : "merge";
  const question = merge.confirmation(action);
  const allowed = action === "merge" ? merge.canMerge : merge.canAutoMerge;
  const stacked = merge.scope !== null && merge.scope.layers.length > 1;
  const said = points.open.length > 0 ? points.open : points.done;
  const notice =
    pr.state === "merged"
      ? gt`It has already been merged.`
      : pr.state === "closed"
        ? gt`It has already been closed.`
        : moved
          ? gt`The branch changed while this was open. Look at the changes before merging.`
          : allowed
            ? null
            : merge.reason;
  const ready = notice === null && allowed;
  const title =
    step === "method"
      ? gt`How to merge`
      : action === "merge" && !stacked
        ? gt`Merge into ${{ branch: pr.baseBranch }}?`
        : question.title;
  return (
    <NdSheet
      open={open}
      onClose={props.onClose}
      onClosed={props.onClosed}
      title={title}
      onBack={step === "method" ? () => goTo(methodFor) : undefined}
    >
      {step === "method" ? (
        merge.methods.map((method) => (
          <NdRow
            key={method}
            title={m(MERGE_METHODS[method].title)}
            subtitle={m(MERGE_METHODS[method].description)}
            selected={method === merge.method}
            trailing={method === merge.method ? <NdIcon name="checkmark" /> : undefined}
            onPress={() => {
              merge.selectMethod(method);
              goTo(methodFor);
            }}
          />
        ))
      ) : (
        <>
          <View style={{ gap: 6, paddingHorizontal: ND.gutter, paddingBottom: 8 }}>
            {notice === null && action !== "disable-auto-merge"
              ? said.map((point) => <NdText key={point}>{point}</NdText>)
              : null}
            {notice === null ? (
              <NdText className="text-nd-muted">{question.message}</NdText>
            ) : (
              <NdText>{notice}</NdText>
            )}
          </View>
          {ready && action !== "disable-auto-merge" && merge.method && merge.methods.length > 1 ? (
            <NdRow
              title={gt({ context: "how a pull request is merged" })`Method`}
              trailing={m(MERGE_METHODS[merge.method].title)}
              chevron
              onPress={() => {
                setMethodFor(step);
                goTo("method");
              }}
            />
          ) : null}
          <View style={{ gap: 10, paddingTop: 10, paddingHorizontal: ND.bubbleGutter }}>
            {ready && action === "merge" && merge.canAutoMerge ? (
              <NdPill label={gt`When everything is ready`} onPress={() => goTo("auto")} />
            ) : null}
            <NdPill
              strong
              disabled={!ready}
              label={
                action !== "merge" || stacked
                  ? question.confirmLabel
                  : points.open.length > 0
                    ? gt`Merge now`
                    : gt({ context: "verb, button that merges a pull request" })`Merge`
              }
              onPress={() => props.onLeave(() => void merge.perform(action, headSha))}
            />
          </View>
        </>
      )}
    </NdSheet>
  );
}
