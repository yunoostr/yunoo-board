import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  allWorkflowRunNodes,
  groupWorkflowRuns,
  isWorkflowStepInDoubt,
  withWorkflowRun,
  workflowNotDoneText,
  workflowResultLines,
} from "@yunoo/client-runtime/workflows";
import { EnvironmentId } from "@yunoo/contracts";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentSessionId } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  BeatCard,
  Card,
  Facts,
  reportFailure,
  useWorkflowThreadOpener,
  workflowRunFeedOf,
} from "./WorkflowStepCard";

export type WorkflowStepParams = {
  readonly environmentId: string;
  readonly runId: string;
  readonly step: string;
};

/** One step of a run, opened from its node in the flow: what it said, its facts, its thread. */
export function WorkflowStepSheet({ route }: StaticScreenProps<WorkflowStepParams>) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const sessionId = useEnvironmentSessionId(environmentId);
  const live = useEnvironmentQuery(serverEnvironment.workflowsLive({ environmentId, input: {} }));
  const detail = useEnvironmentQuery(
    serverEnvironment.workflowRun({ environmentId, input: { runId: route.params.runId } }),
  );
  const snapshot = live.data === null ? null : withWorkflowRun(live.data, detail.data);
  const node =
    snapshot === null
      ? undefined
      : allWorkflowRunNodes(
          groupWorkflowRuns(snapshot.workflows, snapshot.runs, snapshot.questions),
        ).find((candidate) => candidate.run.runId === route.params.runId);
  const feed =
    node === undefined || detail.data === null ? [] : workflowRunFeedOf(node, detail.data);
  const beat = feed
    .flatMap((row) => (row.kind === "quick" ? [] : row.kind === "together" ? row.beats : [row]))
    .find((candidate) => candidate.name === route.params.step);
  // A pill of quick steps is opened by its first one, and a step can join a pill once it ends.
  const quick = feed.find(
    (row) => row.kind === "quick" && row.steps.some((step) => step.name === route.params.step),
  );
  const quickSteps = quick?.kind === "quick" ? quick.steps : [];
  // A thread or a run replaces the leaf sheet so workspace back navigation still works.
  const threadOpener = useWorkflowThreadOpener(
    environmentId,
    (thread) => navigation.dispatch(StackActions.replace("Thread", thread)),
    { replace: true },
  );
  const openRun = (runId: string) =>
    navigation.dispatch(StackActions.replace("WorkflowRun", { environmentId, runId }));
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader
        title={
          quickSteps.length > 1
            ? quickSteps.map((step) => step.name).join(" · ")
            : route.params.step
        }
        onClose={() => navigation.goBack()}
      />
      <ScreenContent>
        <ScrollView
          nestedScrollEnabled
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="px-4 pt-2"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
        >
          {quickSteps.length > 0 ? (
            <Card>
              {quickSteps.map((step) => {
                const lines = workflowResultLines(step.result);
                return (
                  <View key={step.name} className="gap-1">
                    <Text className="font-yunoo-medium text-sm text-foreground">{step.name}</Text>
                    <Facts
                      facts={lines.flatMap((line) =>
                        line.label === null ? [] : [{ label: line.label, value: line.value }],
                      )}
                    />
                    {lines
                      .filter((line) => line.label === null)
                      .map((line) => (
                        <Text key={line.value} className="text-sm text-foreground-secondary">
                          {line.value}
                        </Text>
                      ))}
                  </View>
                );
              })}
            </Card>
          ) : beat === undefined ? (
            <Text className="pt-6 text-center text-sm text-foreground-muted">
              {detail.error ?? live.error ?? gt`Loading the step…`}
            </Text>
          ) : (
            <BeatCard
              beat={beat}
              sessionId={sessionId}
              onOpenThread={beat.thread === null ? null : threadOpener(beat.thread)}
              onOpenRun={openRun}
              close={
                node !== undefined && isWorkflowStepInDoubt(node.run, beat) ? (
                  <CloseStep
                    environmentId={environmentId}
                    runId={node.run.runId}
                    step={beat.name}
                    onRefresh={detail.refresh}
                  />
                ) : null
              }
            />
          )}
        </ScrollView>
      </ScreenContent>
    </View>
  );
}

/** Takes the owner's word that the bot of a step has stopped, which closes the step. */
function CloseStep(props: {
  readonly environmentId: EnvironmentId;
  readonly runId: string;
  readonly step: string;
  /** Reads the run again. */
  readonly onRefresh: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, runId, step } = props;
  const canClose =
    useEnvironmentServerConfig(environmentId)?.environment.capabilities.workflowStepStopped ===
    true;
  const mayClose = useAtomValue(
    serverEnvironment.sayWorkflowStepStopped.permissionAtom(environmentId),
  );
  const sayStopped = useAtomCommand(serverEnvironment.sayWorkflowStepStopped, {
    label: "workflow step stopped",
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  // Taken in the handler itself: a second tap can land before the button shows it.
  const acting = useRef(false);
  const close = async () => {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    const result = await sayStopped({ environmentId, input: { runId, step } });
    acting.current = false;
    setBusy(false);
    props.onRefresh();
    if (result._tag === "Success") return;
    const title = gt`Could not close the step`;
    const told = workflowNotDoneText("close", squashAtomCommandFailure(result), m);
    if (told === null) return reportFailure(title, result);
    Dialog.alert(title, told);
  };
  if (!canClose) return null;
  return (
    <Button
      label={gt`The work has stopped, close the step`}
      disabled={!mayClose}
      loading={busy}
      onPress={() => void close()}
    />
  );
}
