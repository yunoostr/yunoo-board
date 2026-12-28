import { useAtomValue } from "@effect/atom-react";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@yunoo/client-runtime/state/runtime";
import {
  allWorkflowRunNodes,
  groupWorkflowRuns,
  workflowAnswer,
  hasWorkflowPausedSince,
  isWorkflowFinished,
  workflowMovedOnText,
  workflowNotDoneText,
  stepPausedText,
  workflowPausedBeat,
  workflowPauseNote,
  workflowPausedDetail,
  workflowPauseUnreadText,
  workflowResumeInput,
  workflowResultLines,
  workflowRunShown,
  workflowRunToAct,
  workflowRunState,
  type WorkflowBeat,
  type WorkflowRunNode,
  withWorkflowRun,
} from "@yunoo/client-runtime/workflows";
import { EnvironmentId, type WorkflowQuestion } from "@yunoo/contracts";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { T, Var, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RelativeTime } from "../../components/RelativeTime";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentSessionId } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  Card,
  Facts,
  reportFailure,
  useWorkflowThreadOpener,
  workflowRunFeedOf,
} from "./WorkflowStepCard";
import { WORKFLOW_TONE_CLASS, WorkflowChip } from "./WorkflowChip";
import { type QuestionReason, WorkflowQuestionCard } from "./WorkflowQuestionCard";
import { useWorkflowSubjectOpener, workflowSubjectLine } from "./WorkflowSubject";
import { WorkflowTimeline } from "./WorkflowTimeline";

export type WorkflowRunParams = {
  readonly environmentId: string;
  readonly runId: string;
};

function RunBody(props: { readonly environmentId: EnvironmentId; readonly node: WorkflowRunNode }) {
  const { environmentId, node } = props;
  const { run } = node;
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const m = useMessages();
  const sessionId = useEnvironmentSessionId(environmentId);
  const subjectOpener = useWorkflowSubjectOpener(environmentId);
  const detail = useEnvironmentQuery(
    serverEnvironment.workflowRun({ environmentId, input: { runId: run.runId } }),
  );
  const canOperate = useAtomValue(
    serverEnvironment.cancelWorkflowRun.permissionAtom(environmentId),
  );
  const resume = useAtomCommand(serverEnvironment.resumeWorkflowRun, {
    label: "workflow resume",
    reportFailure: false,
  });
  const cancel = useAtomCommand(serverEnvironment.cancelWorkflowRun, {
    label: "workflow cancel",
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const [stopAsked, setStopAsked] = useState(false);
  const [reasons, setReasons] = useState<Readonly<Record<string, QuestionReason>>>({});
  // Steps already there when the run opens are simply shown; later ones arrive with a fade.
  const [openedAtMs] = useState(() => Date.now());
  // Taken in the handler itself: a second tap can land before the busy state renders.
  const acting = useRef(false);
  const act = async (work: () => Promise<void>) => {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    await work();
    acting.current = false;
    setBusy(false);
  };
  const { run: current, isPauseKnown } = workflowRunToAct(run, detail.data?.run ?? null);
  const latest = useRef(current);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a question asked before a change reads the run as it is once answered
  useEffect(() => {
    latest.current = current;
  }, [current]);
  const reported = (
    asked: "resume" | "stop",
    title: string,
    result: AtomCommandResult<unknown, unknown>,
  ) => {
    const told =
      result._tag === "Failure"
        ? workflowNotDoneText(asked, squashAtomCommandFailure(result), m)
        : null;
    if (told === null) return reportFailure(title, result);
    detail.refresh();
    Dialog.alert(title, told);
  };
  const resumeRun = (isStepDone: boolean) =>
    act(async () =>
      reported(
        "resume",
        gt`Could not resume the run`,
        await resume({ environmentId, input: workflowResumeInput(current, note, isStepDone) }),
      ),
    );
  const cancelRun = () =>
    act(
      () =>
        new Promise<void>((done) =>
          Dialog.alert(
            gt`Cancel this run?`,
            gt`Its agents stop and the run cannot be resumed.`,
            [
              { text: gt`Keep it`, style: "cancel", onPress: () => done() },
              {
                text: gt`Cancel run`,
                style: "destructive",
                onPress: () => {
                  if (hasWorkflowPausedSince(current, latest.current)) {
                    detail.refresh();
                    Dialog.alert(gt`Could not cancel the run`, workflowMovedOnText("stop", m));
                    return done();
                  }
                  void cancel({ environmentId, input: workflowRunShown(current) }).then(
                    (result) => {
                      if (result._tag === "Success") setStopAsked(true);
                      reported("stop", gt`Could not cancel the run`, result);
                      done();
                    },
                  );
                },
              },
            ],
            { onDismiss: () => done() },
          ),
        ),
    );
  const openSubject = run.subject === undefined ? null : subjectOpener(run.subject);
  const threadOpener = useWorkflowThreadOpener(environmentId, (thread) =>
    navigation.dispatch(StackActions.push("Thread", thread)),
  );
  const openStep = (step: string) =>
    navigation.dispatch(
      StackActions.push("WorkflowStep", { environmentId, runId: run.runId, step }),
    );

  const state = workflowRunState(node, m);
  const feed = detail.data === null ? null : workflowRunFeedOf(node, detail.data);
  const beats = (feed ?? []).flatMap((row) =>
    row.kind === "quick" ? [] : row.kind === "together" ? row.beats : [row],
  );
  const questionOf = (beat: WorkflowBeat) =>
    beat.kind === "ask" && beat.status === "running"
      ? (node.questions.find((question) => question.name === beat.name) ?? null)
      : null;
  const loose = node.questions.filter(
    (question) => !beats.some((beat) => questionOf(beat) === question),
  );
  const question = (asked: WorkflowQuestion, inline = false) => {
    // A step asked again is a new question, so what was typed for the last one does not follow.
    const reasonKey = `${asked.name}:${asked.askedAt}`;
    return (
      <WorkflowQuestionCard
        inline={inline}
        key={`question:${asked.name}`}
        environmentId={environmentId}
        question={asked}
        isPaused={run.status === "paused"}
        canAnswer={canOperate}
        onOpenThread={asked.thread === null ? null : threadOpener(asked.thread)}
        reason={reasons[reasonKey] ?? null}
        onReason={(next) => setReasons((current) => ({ ...current, [reasonKey]: next }))}
      />
    );
  };
  const pausedAt = feed === null ? null : workflowPausedBeat(feed, run.status);
  // Until the steps of this pause say whether the write may have gone through, there is nothing to
  // decide on: those of an earlier moment say nothing of it.
  const note = isPauseKnown ? workflowPauseNote(pausedAt?.failure, m) : null;
  const isReading = detail.isPending;
  const choices = note?.choices ?? null;
  const cannotResume = busy || !canOperate || run.retired || !isPauseKnown;
  const pause = (
    <Card tone="failed">
      <Text className="font-yunoo-medium text-sm text-danger-foreground">
        {gt({ context: "workflow run status" })`Paused`}
      </Text>
      {(!isPauseKnown && isReading) || (note !== null && note.outcome !== null) ? null : (
        <Text className="text-sm text-foreground">
          {!isPauseKnown
            ? workflowPauseUnreadText(m)
            : run.detail === null
              ? gt`A step failed.`
              : workflowPausedDetail(run.detail, m)}
        </Text>
      )}
      {note === null ? null : <Text className="text-sm text-foreground">{note.text}</Text>}
      {note === null || note.said === null ? null : (
        <Text className="text-sm text-foreground">{note.said}</Text>
      )}
      <Text className="text-xs text-foreground-muted">
        {run.retired
          ? gt`It cannot go on until its workflow version is registered again.`
          : run.resumesAt === null
            ? gt`It waits for you to resume it.`
            : gt`It tries again by itself, or resume it now.`}
      </Text>
      {choices === null ? null : (
        <Button
          label={choices.done}
          tone="secondary"
          disabled={cannotResume}
          onPress={() => void resumeRun(true)}
        />
      )}
      {isPauseKnown || isReading ? null : (
        <Button label={gt`Try again`} tone="secondary" onPress={detail.refresh} />
      )}
      <Button
        label={choices?.again ?? gt`Resume now`}
        tone={choices === null ? "primary" : "secondary"}
        disabled={cannotResume}
        loading={busy && choices === null}
        onPress={() => void resumeRun(false)}
      />
    </Card>
  );
  const ended = run.endedAt !== null;
  // A list sends a large result cut short; the run itself has all of it.
  const resultLines = workflowResultLines(detail.data?.run.result ?? run.result);
  // A result worth showing says more than the last answer it may only repeat.
  const lastAnswer = beats.findLast((beat) => beat.kind === "ask" && beat.status === "completed");
  const answered = lastAnswer === undefined ? null : workflowAnswer(lastAnswer.result);
  const resultSaysMore =
    resultLines.length > 0 &&
    !(resultLines.length === 1 && answered !== null && resultLines[0]?.value === answered.choice);

  return (
    <ScreenScrollView
      contentInsetAdjustmentBehavior="automatic"
      // With the reason's keyboard up, a tap on a choice answers; it does not only put it away.
      keyboardShouldPersistTaps="handled"
      contentContainerClassName="gap-3 px-4 pt-3"
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
    >
      <View className="gap-1 px-1">
        <View className="flex-row items-start gap-3">
          <Text className="min-w-0 flex-1 font-yunoo-bold text-lg text-foreground">
            {run.title}
          </Text>
          <Text className={cn("font-yunoo-medium text-sm", WORKFLOW_TONE_CLASS[state.tone])}>
            {state.word}
          </Text>
        </View>
        <View className="flex-row items-center gap-2">
          <WorkflowChip name={run.workflow} />
          <Text className="text-xs text-foreground-muted">
            <T>
              <Var>{run.workflow}</Var> · started{" "}
              <Var>
                <RelativeTime timestamp={run.startedAt} />
              </Var>
            </T>
          </Text>
        </View>
        {stopAsked && isWorkflowFinished(run) ? (
          <Text className="text-sm text-foreground-muted">
            {gt`The run had already ended: there was nothing left to stop.`}
          </Text>
        ) : null}
        {run.subject === undefined ? null : (
          <Pressable
            accessibilityRole="link"
            disabled={openSubject === null}
            onPress={openSubject ?? undefined}
            className="flex-row items-center gap-1.5 self-start pt-1 active:opacity-60"
          >
            <Text
              className={cn(
                "text-sm",
                openSubject === null ? "text-foreground-secondary" : "text-primary",
              )}
              numberOfLines={1}
            >
              {workflowSubjectLine(run.subject)}
            </Text>
          </Pressable>
        )}
      </View>
      {feed === null ? (
        <>
          <Text className="px-1 text-sm text-foreground-muted">
            {detail.error ?? gt`Loading the run's steps…`}
          </Text>
          {/* What waits on a person comes with the run, not its steps, so it stays answerable. */}
          {run.status === "paused" ? pause : null}
          {node.questions.map((asked) => question(asked))}
        </>
      ) : feed.length === 0 && run.status === "paused" && loose.length === 0 ? (
        // Paused before any step: the pause is all there is to say.
        pause
      ) : (
        <View className="gap-4">
          <WorkflowTimeline
            rows={feed}
            node={node}
            sessionId={sessionId}
            question={questionOf}
            loose={loose}
            renderQuestion={(asked) => question(asked, true)}
            pausedAt={pausedAt}
            pause={pause}
            pausedText={(step) => stepPausedText(detail.data, step, m)}
            onOpenStep={openStep}
            openedAtMs={openedAtMs}
          />
          {ended && run.status === "completed" && resultSaysMore ? (
            <View className="gap-2 border-t border-border pt-3">
              <Facts
                facts={resultLines.flatMap((line) =>
                  line.label === null ? [] : [{ label: line.label, value: line.value }],
                )}
              />
              {resultLines
                .filter((line) => line.label === null)
                .map((line) => (
                  <Text key={line.value} className="text-sm text-foreground">
                    {line.value}
                  </Text>
                ))}
            </View>
          ) : null}
        </View>
      )}
      {!ended && canOperate ? (
        <Button
          tone="text"
          label={gt`Cancel run`}
          disabled={busy}
          onPress={() => void cancelRun()}
        />
      ) : null}
    </ScreenScrollView>
  );
}

/** One run, read from top to bottom: what each agent said, the question it asks, how it ended. */
export function WorkflowRunRouteScreen({ route }: StaticScreenProps<WorkflowRunParams>) {
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const live = useEnvironmentQuery(serverEnvironment.workflowsLive({ environmentId, input: {} }));
  const { runId } = route.params;
  // A run the list leaves out is read on its own: the list holds only the newest runs.
  const lookUp = live.data !== null && !live.data.runs.some((run) => run.runId === runId);
  const unlisted = useEnvironmentQuery(
    lookUp ? serverEnvironment.workflowRun({ environmentId, input: { runId } }) : null,
  );
  const snapshot =
    live.data === null || (lookUp && unlisted.data === null && unlisted.error === null)
      ? null
      : withWorkflowRun(live.data, unlisted.data);
  const gt = useGT();
  const navigation = useNavigation();
  const groups =
    snapshot === null
      ? null
      : groupWorkflowRuns(snapshot.workflows, snapshot.runs, snapshot.questions);
  const node =
    groups === null
      ? undefined
      : allWorkflowRunNodes(groups).find((candidate) => candidate.run.runId === runId);
  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={node?.run.workflow ?? gt({ context: "noun, page title for one workflow run" })`Run`}
        onBack={() => {
          if (navigation.canGoBack()) navigation.goBack();
        }}
      />
      {snapshot === null ? (
        <EmptyState
          variant="plain"
          title={live.error === null ? gt`Loading the run…` : gt`Could not load the run`}
          detail={live.error ?? gt`One moment.`}
        />
      ) : node === undefined ? (
        <EmptyState
          variant="plain"
          title={gt`This run is not in the list`}
          detail={unlisted.error ?? gt`It may be older than the runs this server still lists.`}
        />
      ) : (
        <RunBody key={node.run.runId} environmentId={environmentId} node={node} />
      )}
    </View>
  );
}
