import type { StaticScreenProps } from "@react-navigation/native";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import type { PullRequestReviewVerdict } from "@yunoo/contracts";
import { T, useGT, useMessages, plural, part, select } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { reviewPositionLabel } from "./pullRequestDiffComments";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useNewFrame } from "../../new-design/frame/new-frame-context";
import { NdReviewSheet } from "../../new-design/review/NdReviewSheet";
import { PullRequestSheetContent as SheetContent } from "./PullRequestSheetContent";
import { PullRequestCompletionSuggestions } from "./PullRequestCompletionSuggestions";
import { usePullRequestReviewForm, type PullRequestReviewParams } from "./usePullRequestReviewForm";

export function PullRequestReviewSheet({ route }: StaticScreenProps<PullRequestReviewParams>) {
  const newFrame = useNewFrame();
  return newFrame ? <NdReviewSheet params={route.params} /> : <ReviewSheet params={route.params} />;
}

function ReviewSheet({ params }: { readonly params: PullRequestReviewParams }) {
  const gt = useGT();
  const m = useMessages();
  const form = usePullRequestReviewForm(params);
  const { reviewing, body, setBody, completions, offered, reviewedHeadSha } = form;
  const { stale, canSubmitComments } = form;
  const [requestedVerdict, setRequestedVerdict] = useState<PullRequestReviewVerdict>("comment");
  const verdict = offered.find((option) => option.value === requestedVerdict) ?? offered[0];
  const summaryRequired = form.summaryRequired(verdict?.value);
  return (
    <SheetContent
      title={reviewing ? gt`Submit review` : gt`Add comment`}
      subtitle={`#${params.number} · ${
        reviewing && reviewedHeadSha
          ? gt`reviewing ${{ sha: reviewedHeadSha.slice(0, 7) }}`
          : params.repository
      }`}
      busy={form.busy}
      footer={
        <Button
          label={
            form.busy
              ? gt`Submitting…`
              : reviewing
                ? verdict?.value === "approve"
                  ? gt({ context: "review verdict" })`Approve`
                  : verdict?.value === "request-changes"
                    ? gt`Request changes`
                    : gt`Submit review`
                : gt`Post comment`
          }
          fullWidth
          tone="contrast"
          loading={form.busy}
          disabled={!form.canSubmit(verdict?.value)}
          onPress={() => void form.perform(verdict?.value)}
        />
      }
    >
      {reviewing && offered.length > 1 ? (
        <SegmentedControl
          options={offered.map((option) => ({ value: option.value, label: m(option.title) }))}
          selected={verdict?.value ?? "comment"}
          onSelect={(value) => {
            if (!form.busy) setRequestedVerdict(value);
          }}
          size="compact"
        />
      ) : null}
      <Text className="px-4 text-xs text-foreground-muted">
        {reviewing ? gt`Summary` : gt({ context: "noun, field label" })`Comment`}
      </Text>
      <PullRequestCompletionSuggestions completions={completions} />
      <TextInput
        multiline
        selection={completions.selection}
        onSelectionChange={completions.onSelectionChange}
        onBlur={completions.onBlur}
        accessibilityLabel={
          reviewing ? gt`Review summary` : gt({ context: "noun, field label" })`Comment`
        }
        placeholder={
          reviewing
            ? summaryRequired
              ? gt`Summary required to request changes…`
              : gt`Summarize your review…`
            : gt`Write a comment…`
        }
        placeholderTextColorClassName="accent-foreground-muted"
        editable={form.ready && !form.busy}
        value={body}
        maxLength={65536}
        onChangeText={setBody}
        className="min-h-36 rounded-[20px] bg-grouped-card p-4 text-base text-foreground"
        style={{ textAlignVertical: "top" }}
      />
      {reviewing && form.drafts.length ? (
        <View className="gap-2">
          <Text className="text-sm font-yunoo-medium">
            {gt`${plural(
              { count: form.drafts.length },
              {
                one: part`${{ count: form.drafts.length }} pending line comment`,
                other: part`${{ count: form.drafts.length }} pending line comments`,
              },
            )}`}
          </Text>
          {form.drafts.map((draft) => (
            <Pressable
              key={draft.id}
              accessibilityRole="button"
              disabled={form.busy}
              onPress={() => form.openDraft(draft)}
              className="gap-1 rounded-[20px] bg-grouped-card p-4"
            >
              <Text className="font-mono text-xs text-foreground-muted">
                {draft.path} · {reviewPositionLabel(draft.position, m)}
              </Text>
              <Text numberOfLines={3} className="text-sm">
                {draft.body}
              </Text>
              <Text className="text-2xs text-foreground-muted">
                {draft.headSha !== form.headSha
                  ? gt`Branch changed · Tap to choose a new line`
                  : gt`Tap to edit`}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {reviewing && stale ? (
        <Text className="text-sm text-danger-foreground">
          <T>
            The branch changed since you wrote a comment. Choose its current line before submitting.
          </T>
        </Text>
      ) : null}
      {reviewing && !canSubmitComments ? (
        <Text className="text-sm text-danger-foreground">
          {gt`You can no longer submit line comments on this ${select(
            {
              term: changeRequestTermKind(sourceControlClients.get(form.provider).changeRequest),
            },
            {
              mr: "merge request",
              cr: "change request",
              other: "pull request",
            },
          )}. Your drafts are kept here.`}
        </Text>
      ) : null}
      {form.error ? (
        <Text selectable className="text-sm text-danger-foreground">
          {form.error}
        </Text>
      ) : null}
    </SheetContent>
  );
}
