import { useNavigation } from "@react-navigation/native";
import type { PullRequestActivity, PullRequestDetail } from "@yunoo/contracts";
import { useGT } from "gt-react-native";

import type { PullRequestParams } from "../../features/pull-requests/usePullRequestDiff";
import { usePullRequestMerge } from "../../features/pull-requests/usePullRequestMerge";
import { usePullRequestReviewDraft } from "../../features/pull-requests/usePullRequestReviewDraft";
import type { PullRequestStackState } from "../../features/pull-requests/usePullRequestStack";
import { ND } from "../metrics";
import { NdPageActions, NdPill } from "../NdPill";
import { NdText } from "../NdText";
import { MergeSheet } from "./MergeSheet";
import type { PullRequestSheetsState } from "./useSheets";

/** Giving a review and merging, or the way forward of a draft or a closed pull request. */
export function PullRequestFoot(props: {
  readonly params: PullRequestParams;
  readonly pr: PullRequestDetail;
  readonly stack: PullRequestStackState;
  readonly sheets: PullRequestSheetsState;
  readonly canReview: boolean;
  readonly activity: PullRequestActivity | null;
  readonly activityError: string | null;
}) {
  const { params, pr, stack, sheets, canReview } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const merge = usePullRequestMerge({ pr, params, stack });
  const { draft } = usePullRequestReviewDraft(params);
  const { status, stateAction } = merge;
  const drafts = draft.comments.length;
  const forward = status?.action;
  const waitingForHost = pr.state === "open" && pr.autoMergeEnabled === true && !forward;
  const mergeable = (merge.canMerge && status === null) || merge.canAutoMerge;
  const showsMerge = pr.state === "open" || forward !== undefined;
  // A merge the host or the rules refuse says why, above the button it turns off.
  const reason = pr.state === "open" && !forward && !mergeable && !merge.busy ? merge.reason : null;
  return (
    <>
      {/* It stays even without a button: merged elsewhere while it is open, it has to say so. */}
      <MergeSheet
        {...sheets.props("merge")}
        pr={pr}
        merge={merge}
        activity={props.activity}
        activityError={props.activityError}
      />
      {reason === null ? null : (
        <NdText
          size="note"
          className="bg-nd-canvas text-center text-nd-muted"
          style={{ paddingHorizontal: ND.gutter, paddingTop: 6 }}
        >
          {reason}
        </NdText>
      )}
      {canReview || showsMerge ? (
        <NdPageActions>
          {canReview ? (
            <NdPill
              className="flex-1"
              label={drafts > 0 ? gt`My review · ${{ count: drafts }}` : gt`Give my review`}
              onPress={() =>
                navigation.navigate("PullRequestReview", {
                  ...params,
                  mode: "review",
                  reviewedHeadSha: pr.headSha,
                })
              }
            />
          ) : null}
          {showsMerge ? (
            <NdPill
              className="flex-1"
              strong
              busy={merge.busy || stateAction.busy}
              disabled={forward ? false : !mergeable}
              label={
                merge.busy || stateAction.busy
                  ? gt`Working…`
                  : forward || waitingForHost
                    ? (status?.label ?? "")
                    : gt({ context: "verb, button that merges a pull request" })`Merge`
              }
              onPress={() => (forward ? void stateAction.perform(forward) : sheets.show("merge"))}
            />
          ) : null}
        </NdPageActions>
      ) : null}
    </>
  );
}
