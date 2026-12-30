import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentWorkflowQuestion } from "@yunoo/client-runtime/state/codeWorkflows";
import { readWorkflowQuestion } from "@yunoo/client-runtime/workflows";
import type { EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useWorkflowQuestions } from "../../state/code-workflows";
import { useInboxEnvironmentOffline } from "../../state/inbox";
import { useEnvironmentPresentation } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { CodeIcon } from "../automations/CodeWorkflowRows";
import { type QuestionReason, WorkflowQuestionCard } from "../workflows/WorkflowQuestionCard";
import { InboxLinkRow } from "./InboxLinkRow";
import { InboxRowLayout } from "./InboxRow";

type Question = EnvironmentWorkflowQuestion["item"];

function WorkflowFace(props: { readonly size: number }) {
  return (
    <View
      className="items-center justify-center rounded-lg bg-subtle"
      style={{ width: props.size, height: props.size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <CodeIcon size={props.size / 2} />
    </View>
  );
}

/** What a workflow written in code asks, as a line of the inbox. */
export function WorkflowQuestionRow(props: {
  readonly item: Question;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { item } = props;
  const { title } = readWorkflowQuestion(item.question);
  const excerpt = gt`The workflow waits for your answer to go on.`;
  return (
    <InboxRowLayout
      leading={<WorkflowFace size={36} />}
      about={item.run.workflow}
      date={item.createdAt}
      title={title}
      excerpt={excerpt}
      hasDot
      selected={props.selected}
      accessibilityLabel={`${item.run.workflow}: ${title}. ${excerpt}`}
      onPress={props.onPress}
    />
  );
}

/** Why an answer cannot be sent for now; null when it can. */
function useHeldText(environmentId: EnvironmentId) {
  const gt = useGT();
  const { stopped, unread, loading } = useWorkflowQuestions();
  const isAway = useInboxEnvironmentOffline(environmentId);
  const { presentation } = useEnvironmentPresentation(environmentId);
  const machine = presentation?.entry.target.label ?? "";
  if (isAway) return gt`${{ machine }} is offline.`;
  if (stopped.includes(environmentId)) {
    return gt`The workflow files are stopped on ${{ label: machine }}. You can answer once they are allowed again.`;
  }
  if (unread.includes(environmentId)) {
    return gt`What the workflows ask could not be read. You can answer once it is.`;
  }
  return loading.includes(environmentId) ? gt`Checking that this still waits for you…` : null;
}

export interface WorkflowQuestionProps {
  readonly environmentId: EnvironmentId;
  readonly item: Question;
  /** It is not in the list any more, whatever the reason: shown as it was. */
  readonly hasLeft: boolean;
}

/** The question and its answers, or what became of it. */
export function WorkflowQuestionBody(
  props: WorkflowQuestionProps & {
    /** The page already shows the title and who asks, and is the only background. */
    readonly bare?: boolean;
  },
) {
  const gt = useGT();
  const { bare = false, environmentId, hasLeft, item } = props;
  const { question, run } = item;
  const canAnswer = useAtomValue(
    serverEnvironment.answerWorkflowQuestion.permissionAtom(environmentId),
  );
  const held = useHeldText(environmentId);
  const [reason, setReason] = useState<QuestionReason | null>(null);
  const [answered, setAnswered] = useState<string | null>(null);
  // While nothing tells whether it still waits, it is not said to be over.
  const isOver = answered !== null || (hasLeft && held === null);
  return isOver ? (
    <>
      {bare ? null : (
        <Text accessibilityRole="header" className="font-yunoo-bold text-3xl">
          {readWorkflowQuestion(question).title}
        </Text>
      )}
      <Text accessibilityLiveRegion="polite" textRole="body" className="text-foreground-muted">
        {answered === null
          ? gt`This question no longer waits for you.`
          : run.status === "paused"
            ? gt`You answered “${{ choice: answered }}”. The run is paused: open it and resume it for it to go on.`
            : gt`You answered “${{ choice: answered }}”. The workflow goes on.`}
      </Text>
      {/* What was typed and not sent can still be read and copied. */}
      {answered !== null || reason === null || reason.text.trim() === "" ? null : (
        <Text selectable textRole="body">
          {reason.text}
        </Text>
      )}
    </>
  ) : (
    <>
      {held === null ? null : (
        <Text accessibilityRole="alert" textRole="footnote" className="text-foreground-muted">
          {held}
        </Text>
      )}
      <WorkflowQuestionCard
        environmentId={environmentId}
        question={question}
        isPaused={run.status === "paused"}
        canAnswer={canAnswer || held !== null}
        isHeld={held !== null}
        onOpenThread={null}
        reason={reason}
        onReason={setReason}
        onAnswered={setAnswered}
        bare={bare}
      />
    </>
  );
}

/** The question of a workflow written in code, with its answers and the way to the run that asks. */
export function WorkflowQuestionPage(props: WorkflowQuestionProps) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const { environmentId } = props;
  const { run } = props.item;
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      showsVerticalScrollIndicator={false}
      // With the reason's keyboard up, a tap on a choice answers; it does not only put it away.
      keyboardShouldPersistTaps="handled"
      className="flex-1 bg-screen"
      contentContainerClassName="gap-4 px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
    >
      <View className="flex-row items-center gap-3">
        <WorkflowFace size={24} />
        <Text textRole="body" numberOfLines={1} className="min-w-0 shrink text-foreground-muted">
          {run.workflow}
        </Text>
      </View>
      <WorkflowQuestionBody {...props} />
      <View className="border-t border-border">
        <InboxLinkRow
          label={gt`See the run`}
          onPress={() => navigation.navigate("WorkflowRun", { environmentId, runId: run.runId })}
        />
      </View>
    </ScrollView>
  );
}
