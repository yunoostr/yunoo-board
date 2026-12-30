import { useNavigation } from "@react-navigation/native";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import type { PullRequestReviewVerdict } from "@yunoo/contracts";
import { part, plural, select, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppTextInput } from "../../components/ui/AppText";
import { FitSheet } from "../../components/ui/FitSheet";
import { PullRequestCompletionSuggestions } from "../../features/pull-requests/PullRequestCompletionSuggestions";
import { reviewPositionLabel } from "../../features/pull-requests/pullRequestDiffComments";
import {
  usePullRequestReviewForm,
  type PullRequestReviewParams,
} from "../../features/pull-requests/usePullRequestReviewForm";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { HideSystemBar } from "../HideSystemBar";
import { ND } from "../metrics";
import { NdIconButton, TITLE_MAX_SCALE } from "../NdHeader";
import { NdPill } from "../NdPill";
import { NdRow, NdSectionTitle } from "../NdRow";
import { NdText, useNewDesignTextStyle } from "../NdText";
import { changedFileName } from "./CodeFile";

/** My review of a pull request, or a comment on it: what is written here is what is sent. */
export function NdReviewSheet({ params }: { readonly params: PullRequestReviewParams }) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const textStyle = useNewDesignTextStyle("body");
  const form = usePullRequestReviewForm(params);
  const { reviewing, completions, drafts, reviewedHeadSha, state } = form;
  // The pill that was touched is the one that works; the others only wait for it.
  const [sent, setSent] = useState<PullRequestReviewVerdict | "comment-only" | null>(null);
  const send = (verdict: PullRequestReviewVerdict | undefined) => {
    setSent(verdict ?? "comment-only");
    void form.perform(verdict);
  };
  const offers = (verdict: PullRequestReviewVerdict) =>
    form.offered.some((option) => option.value === verdict);
  const pill = (verdict: PullRequestReviewVerdict, label: string, strong = false) =>
    offers(verdict) ? (
      <NdPill
        key={verdict}
        label={label}
        strong={strong}
        busy={form.busy && sent === verdict}
        disabled={!form.canSubmit(verdict) || (form.busy && sent !== verdict)}
        onPress={() => send(verdict)}
      />
    ) : null;
  const term = changeRequestTermKind(sourceControlClients.get(form.provider).changeRequest);
  const settledElsewhere =
    state === "merged"
      ? gt`This ${select({ term }, { mr: "merge request", cr: "change request", other: "pull request" })} has been merged. There is nothing left to review.`
      : state === "closed"
        ? gt`This ${select({ term }, { mr: "merge request", cr: "change request", other: "pull request" })} has been closed. There is nothing left to review.`
        : null;
  const summaryNeeded = offers("request-changes") && form.summaryRequired("request-changes");
  const problems = [
    form.error,
    reviewing ? settledElsewhere : null,
    reviewing && form.headSha !== undefined && form.stale
      ? gt`The branch changed since you wrote a comment. Choose its current line before submitting.`
      : null,
    reviewing && settledElsewhere === null && state !== undefined && !form.canSubmitComments
      ? gt`You can no longer submit line comments on this ${select({ term }, { mr: "merge request", cr: "change request", other: "pull request" })}. Your drafts are kept here.`
      : null,
  ].filter((problem) => problem !== null);
  return (
    <FitSheet
      avoidsKeyboard
      keyboardShouldPersistTaps="handled"
      contentContainerClassName=""
      contentContainerStyle={{ paddingTop: 4, paddingBottom: 12 }}
      header={
        <View
          className="flex-row items-center"
          style={{ minHeight: 60, paddingTop: 12, paddingLeft: ND.gutter, paddingRight: 10 }}
        >
          <HideSystemBar />
          <NdText
            size="title"
            accessibilityRole="header"
            maxFontSizeMultiplier={TITLE_MAX_SCALE}
            className="min-w-0 flex-1"
          >
            {reviewing ? gt`My review` : gt`Add comment`}
          </NdText>
          <NdIconButton
            icon="xmark"
            label={gt`Close`}
            disabled={form.busy}
            onPress={() => navigation.goBack()}
          />
        </View>
      }
      footer={
        <View style={{ gap: 10, paddingHorizontal: ND.bubbleGutter }}>
          {reviewing ? (
            <>
              {pill("comment", gt`Only comment`)}
              {pill("request-changes", gt`Request changes`)}
              {pill("approve", gt({ context: "review verdict" })`Approve`, true)}
            </>
          ) : (
            <NdPill
              strong
              label={gt`Post comment`}
              busy={form.busy}
              disabled={!form.canSubmit(undefined)}
              onPress={() => send(undefined)}
            />
          )}
        </View>
      }
    >
      <View style={{ gap: 12 }} pointerEvents={form.busy ? "none" : "auto"}>
        <View style={{ gap: 8, paddingHorizontal: ND.bubbleGutter }}>
          <PullRequestCompletionSuggestions completions={completions} />
          <AppTextInput
            multiline
            selection={completions.selection}
            onSelectionChange={completions.onSelectionChange}
            onBlur={completions.onBlur}
            accessibilityLabel={
              reviewing ? gt`Review summary` : gt({ context: "noun, field label" })`Comment`
            }
            placeholder={
              !reviewing
                ? gt`Write a comment…`
                : summaryNeeded
                  ? gt`A word, needed to request changes`
                  : gt`A word, if you like`
            }
            placeholderTextColorClassName="accent-nd-muted"
            editable={form.ready && !form.busy}
            value={form.body}
            maxLength={65536}
            onChangeText={form.setBody}
            className="border-0 bg-nd-bubble text-nd-text"
            style={[
              textStyle,
              {
                minHeight: 104,
                paddingHorizontal: 18,
                paddingVertical: 14,
                borderRadius: ND.bubbleRadius,
                textAlignVertical: "top",
              },
            ]}
          />
        </View>
        {reviewing && drafts.length > 0 ? (
          <View>
            <NdSectionTitle first>
              {gt`${plural(
                { count: drafts.length },
                {
                  one: part`Sent with it: ${{ count: drafts.length }} remark on a line`,
                  other: part`Sent with it: ${{ count: drafts.length }} remarks on lines`,
                },
              )}`}
            </NdSectionTitle>
            {drafts.map((draft) => (
              <NdRow
                key={draft.id}
                icon="text.bubble"
                title={draft.body}
                titleLines={3}
                subtitle={
                  draft.headSha !== form.headSha && form.headSha !== undefined
                    ? gt`Branch changed · Tap to choose a new line`
                    : `${changedFileName(draft.path)} · ${reviewPositionLabel(draft.position, m)}`
                }
                chevron
                disabled={form.busy}
                onPress={() => form.openDraft(draft)}
              />
            ))}
          </View>
        ) : null}
        {problems.map((problem) => (
          <NdText
            key={problem}
            selectable
            size="secondary"
            className="text-nd-negative"
            style={{ paddingHorizontal: ND.gutter }}
          >
            {problem}
          </NdText>
        ))}
        {reviewing && reviewedHeadSha ? (
          <NdText size="note" className="text-nd-muted" style={{ paddingHorizontal: ND.gutter }}>
            {`#${params.number} · ${gt`reviewing ${{ sha: reviewedHeadSha.slice(0, 7) }}`}`}
          </NdText>
        ) : null}
      </View>
    </FitSheet>
  );
}
