import { useAtomValue } from "@effect/atom-react";
import { StackActions, type StaticScreenProps, useNavigation } from "@react-navigation/native";
import {
  isWorkflowAtWork,
  isWorkflowFinished,
  isWorkflowRunCutOff,
  stepAsksLines,
  stepPausedLines,
  workflowPausedDetail,
  type WorkflowRunFollowed,
  workflowWaitsFor,
} from "@yunoo/client-runtime/workflows";
import {
  AUTOMATION_TRIGGER_ID,
  AutomationId,
  AutomationNotFoundError,
  AutomationRunError,
  type AutomationProjectServices,
  type AutomationRunSource,
  type AutomationStep,
  EnvironmentId,
  isAutomationUnreadable,
  type WorkflowRunDetail,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BotFace } from "../../components/BotFace";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { automationEnvironment, useEnvironmentAutomations } from "../../state/automations";
import { automationInbox, useWaitingApprovals } from "../../state/automation-inbox";
import { useEnvironmentQuery } from "../../state/query";
import { useWorkflowThreadOpener } from "../workflows/WorkflowStepCard";
import { StepMark, type StepTone, usePalette } from "../workflows/WorkflowTimeline";
import { botStepRun, itemName, promptThread, useGivenText, useRunDetail } from "./automationBotRun";
import { AutomationFailedStep } from "./AutomationFailedStep";
import { addressOf, type Results, written } from "./automationInfos";
import { AutomationsNotListed } from "./AutomationNotices";
import {
  branchTaken,
  hasEnded,
  type RanState,
  type RanStep,
  ranResults,
  ranStep,
  ranStopped,
  ranTrigger,
  stepsTaken,
  stoppedOn,
  touchedBy,
} from "./automationRun.logic";
import { ResumeRun, StopRun } from "./AutomationRunStop";
import { isSaidDone, useMoments, useNotBegunText, useOpening } from "./automationRunText";
import type { StepDraft } from "./AutomationStepFix";
import { botOf, type StepBots, useStepBots, useStepName } from "./automationStepText";
import { useWhen, useWithheldText } from "./automationText";
import { useTriggerText } from "./automationTriggerText";

export type AutomationRunParams = {
  readonly environmentId: string;
  readonly automationId: string;
  readonly runId: string;
};

const TONES: Readonly<Record<RanState, StepTone>> = {
  none: "quiet",
  running: "working",
  waiting: "input",
  done: "done",
  failed: "failed",
  cut: "ended",
};

/** What the name of a step does not say of it: the path taken, an answer, what is not the usual. */
function useAside(fixed: ReadonlyArray<string>) {
  const gt = useGT();
  const { moment } = useMoments();
  return (step: AutomationStep, ran: RanStep, awayOn: string | null): string | null => {
    const result = ran.main?.result ?? null;
    switch (ran.state) {
      case "none":
      case "failed":
        return null;
      case "cut":
        return gt`stopped here`;
      case "running":
        return awayOn === null
          ? gt`running…`
          : gt`waiting for ${{ machine: awayOn }}, which is off`;
      case "waiting":
        if (step.type === "workflow") return gt`its workflow is paused`;
        if (step.type !== "wait") return gt`waiting for your answer`;
        return ran.until === null
          ? gt`waiting before it goes on`
          : gt`goes on ${{ when: moment(ran.until) }}`;
      case "done":
        break;
    }
    if (step.type === "condition") return branchTaken(step, ran) === "yes" ? gt`Yes` : gt`No`;
    if (step.type === "approval") {
      return typeof result !== "object" || result === null
        ? gt`no answer in time`
        : branchTaken(step, ran) === "yes"
          ? gt`approved`
          : gt`refused`;
    }
    if (ranStopped(step, result)) return gt`its workflow was stopped`;
    if (isSaidDone(result)) return gt`marked as already done`;
    if (typeof result === "object" && result !== null && "empty" in result) {
      return gt`nothing to write`;
    }
    return fixed.includes(step.id) ? gt`done after a correction` : null;
  };
}

function Row(props: {
  readonly tone: StepTone;
  readonly name: string;
  readonly aside: string | null;
  readonly time: string | null;
  readonly isLast: boolean;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const palette = usePalette();
  const { aside, name, time, tone } = props;
  const state =
    tone === "done"
      ? gt({ context: "workflow step status" })`Done`
      : tone === "failed"
        ? gt({ context: "workflow step status" })`Failed`
        : "";
  return (
    <View className="flex-row gap-3">
      <View className="items-center gap-1">
        <StepMark tone={tone} palette={palette} />
        {props.isLast ? null : <View className="w-0.5 flex-1 rounded-full bg-border" />}
      </View>
      <View className={cn("min-w-0 flex-1 gap-3", props.isLast ? "pb-2" : "pb-5")}>
        <View
          accessible
          accessibilityLabel={[name, state, aside ?? "", time ?? ""]
            .filter((part) => part !== "")
            .join(", ")}
          className="flex-row items-baseline gap-3"
        >
          <View className="min-w-0 flex-1 flex-row flex-wrap items-baseline gap-x-2.5">
            <Text className="min-w-0 shrink text-base text-foreground">{name}</Text>
            {aside === null ? null : (
              <Text textRole="footnote" className="text-foreground-muted">
                {aside}
              </Text>
            )}
          </View>
          {time === null ? null : (
            <Text textRole="footnote" className="text-foreground-muted tabular-nums">
              {time}
            </Text>
          )}
        </View>
        {props.children}
      </View>
    </View>
  );
}

const ANSWER_LINES = 8;

/** What a bot answered, with its face; its thread, a tap away, has the rest. */
function BotSaid(props: {
  readonly bots: StepBots;
  readonly step: Extract<AutomationStep, { readonly type: "bot" }>;
  readonly detail: WorkflowRunFollowed;
  readonly open: (() => void) | null;
}) {
  const gt = useGT();
  const givenText = useGivenText();
  const withheld = useWithheldText();
  const { bots, open, step } = props;
  const run = botStepRun(props.detail, step.id);
  const worked = botOf(bots, step);
  const given = (step.answers ?? []).flatMap((answer) => {
    const text = givenText(run?.result?.answers[answer.key]);
    return text === null ? [] : [{ label: answer.label, text }];
  });
  const lines = given.map(({ label, text }) =>
    given.length === 1 ? gt`“${{ text }}”` : gt`${{ item: label }}: ${{ result: text }}`,
  );
  if (lines.length === 0) return null;
  return (
    <Pressable
      accessibilityRole={open === null ? "text" : "button"}
      accessibilityHint={open === null ? undefined : gt`Open its thread`}
      disabled={open === null}
      onPress={open ?? undefined}
      className="flex-row items-start gap-3 active:opacity-60"
    >
      {worked === undefined ? null : (
        <BotFace environmentId={worked.environmentId} bot={worked.bot} mood="idle" size={28} />
      )}
      <View className="min-w-0 flex-1 gap-1">
        {lines.map((line) => (
          <Text
            key={line}
            numberOfLines={ANSWER_LINES}
            textRole="footnote"
            className="text-foreground-muted"
          >
            {withheld(line)}
          </Text>
        ))}
      </View>
    </Pressable>
  );
}

interface BodyProps {
  readonly environmentId: EnvironmentId;
  readonly automationId: AutomationId;
  readonly source: AutomationRunSource;
  readonly detail: WorkflowRunFollowed;
  readonly services: AutomationProjectServices | undefined;
  readonly machine: string;
  readonly isAway: boolean;
  /** Reads the run again. */
  readonly onRefresh: () => void;
}

/** What to say of a step under its name, once it is not over or a bot answered. */
function StepNews(
  props: BodyProps & {
    readonly bots: StepBots;
    readonly results: Results;
    readonly step: AutomationStep;
    readonly ran: RanStep;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const withheld = useWithheldText();
  const navigation = useNavigation();
  const { detail, environmentId, ran, step } = props;
  const opener = useWorkflowThreadOpener(environmentId, (thread) =>
    navigation.dispatch(StackActions.push("Thread", thread)),
  );
  const run = step.type === "bot" ? botStepRun(detail, step.id) : null;
  const thread =
    run?.thread ?? (step.type === "prompt" ? promptThread(ran.main?.result ?? undefined) : null);
  const open = thread === null ? null : opener(thread);
  const waiting = ran.state === "waiting" ? stepPausedLines(detail, step.id, m) : [];
  const asking = ran.state === "waiting" ? stepAsksLines(detail, step.id, m) : [];
  const asks =
    ran.state === "waiting" && step.type === "approval"
      ? written(step.question, props.results)
      : "";
  const approvals = useWaitingApprovals(environmentId, props.automationId);
  const mayAnswer = useAtomValue(automationInbox.answer.permissionAtom(environmentId));
  const request =
    ran.state === "waiting"
      ? approvals.find((item) => item.runId === detail.run.runId && item.step === step.id)
      : undefined;
  const isOver = ran.state === "done" || ran.state === "cut" || ran.state === "failed";
  if (step.type === "bot" && ran.state === "done") {
    return <BotSaid bots={props.bots} step={step} detail={detail} open={open} />;
  }
  if (
    waiting.length + asking.length === 0 &&
    asks === "" &&
    request === undefined &&
    (open === null || (isOver && step.type !== "prompt"))
  ) {
    return null;
  }
  return (
    <View className="gap-2">
      {asks === "" ? null : <Text className="text-base text-foreground">{withheld(asks)}</Text>}
      {asking.map(({ text, runId }) => (
        <View key={runId} className="gap-2">
          <Text textRole="footnote" className="text-foreground-muted">
            {withheld(text)}
          </Text>
          <Button
            size="compact"
            label={gt`Reply`}
            onPress={() => navigation.navigate("WorkflowRun", { environmentId, runId })}
          />
        </View>
      ))}
      {waiting.map((line) => (
        <Text key={line.runId ?? line.text} textRole="footnote" className="text-foreground-muted">
          {withheld(line.text)}
        </Text>
      ))}
      {request === undefined ? null : (
        <Button
          size="compact"
          label={gt`Reply`}
          disabled={!mayAnswer}
          onPress={() => navigation.navigate("InboxItem", { environmentId, itemId: request.id })}
        />
      )}
      {open === null ? null : (
        <Button
          size="compact"
          label={run?.status === "waiting" ? gt`Answer in its thread` : gt`Open its thread`}
          onPress={open}
        />
      )}
    </View>
  );
}

function RunBody(props: BodyProps) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const { automationId, detail, environmentId, isAway, source } = props;
  const { graph, item } = source;
  const { run } = detail;
  const when = useWhen();
  const { moment, time } = useMoments();
  const opening = useOpening();
  const withheld = useWithheldText();
  const bots = useStepBots(environmentId);
  const stepName = useStepName(bots);
  const triggerText = useTriggerText(environmentId, props.services);
  const aside = useAside(source.fixed ?? []);
  const notBegun = useNotBegunText()({ ...source, status: run.status });
  /** What was changed of a step and not sent, by step: a run tried again by itself keeps it. */
  const [drafts, setDrafts] = useState<Readonly<Record<string, StepDraft>>>({});

  const [stopAsked, setStopAsked] = useState(false);

  const results = ranResults(graph, detail, source.trigger);
  const trigger = ranTrigger(detail);
  const steps = stepsTaken(graph, detail);
  const failed = stoppedOn(graph, detail);
  const isOver = hasEnded(run.status);
  const away = workflowWaitsFor(run);
  const current = steps.find(({ ran }) => ran.state === "running" || ran.state === "waiting")?.step;
  const isAtWork = isWorkflowAtWork(
    run,
    current?.type === "workflow" && ranStep(detail, current).state !== "waiting",
  );
  const latest = useRef(run);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a question asked before a change reads the run as it is once answered
  useEffect(() => {
    latest.current = run;
  }, [run]);
  const waits = steps.some(({ step, ran }) => ran.state === "waiting" && step.type !== "wait");
  const state = ((): { readonly text: string; readonly isWrong: boolean } => {
    if (notBegun !== null) return { text: opening(notBegun), isWrong: false };
    switch (run.status) {
      case "running":
      case "waiting":
        return {
          text: waits
            ? opening(gt`waiting for your answer`)
            : away !== null
              ? gt`Waiting for ${{ machine: away.machine }}, which is off. The run goes on by itself once it is back.`
              : gt`Running since ${{ when: when.past(run.startedAt) }}`,
          isWrong: false,
        };
      case "completed":
        return {
          text: gt`${{ when: opening(when.past(run.endedAt ?? run.startedAt)) }}: finished`,
          isWrong: false,
        };
      case "paused":
        return { text: gt`Stopped ${{ when: when.past(run.updatedAt) }}`, isWrong: true };
      case "stopped":
      case "cancelled":
        return {
          text: gt`${{ when: opening(when.past(run.endedAt ?? run.startedAt)) }}: stopped before the end`,
          isWrong: run.status === "stopped",
        };
      default:
        return {
          text: opening(gt`in a state this version of Yunoo does not know`),
          isWrong: false,
        };
    }
  })();
  const news = [
    ...(stopAsked && isWorkflowFinished(run)
      ? [gt`The run had already ended: there was nothing left to stop.`]
      : []),
    ...(isAway
      ? [gt`${{ machine: props.machine }} is offline. Its items may be out of date.`]
      : []),
    ...(source.publishedVersion === source.version
      ? []
      : [gt`The automation has changed since this run. These are its steps as they were then.`]),
    ...(notBegun === null && (run.status === "cancelled" || run.status === "stopped")
      ? [gt`This run was stopped before the end. What came next was not done.`]
      : []),
    ...(run.status === "paused" && failed === null
      ? [
          [
            isWorkflowRunCutOff(run)
              ? workflowPausedDetail(run.detail ?? "", m)
              : gt`This run has stopped before the end.`,
            ...(run.resumesAt === null
              ? []
              : [gt`It tries again by itself ${{ when: moment(run.resumesAt) }}.`]),
            ...(run.retired
              ? [
                  gt`This run cannot be resumed: the version of the automation it follows is not loaded.`,
                ]
              : []),
          ].join(" "),
        ]
      : []),
  ];
  const card = (step: AutomationStep | null, ran: RanStep) => {
    const id = step?.id ?? AUTOMATION_TRIGGER_ID;
    return (
      <AutomationFailedStep
        key={`${id}@${run.pauses}`}
        environmentId={environmentId}
        automationId={automationId}
        source={source}
        detail={detail}
        results={results}
        bots={bots}
        step={step}
        ran={ran}
        isAway={isAway}
        draft={drafts[id]}
        onDraft={(change) => setDrafts((before) => ({ ...before, [id]: change(before[id]) }))}
        onResumed={() => setDrafts({})}
        onRefresh={props.onRefresh}
      />
    );
  };
  return (
    <ScreenScrollView
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      // With a field's keyboard up, a tap on a button acts; it does not only put it away.
      keyboardShouldPersistTaps="handled"
      contentContainerClassName="gap-6 px-5 pt-3"
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
    >
      <View className="gap-1">
        <Text accessibilityRole="header" className="font-yunoo-bold text-lg text-foreground">
          {item === undefined ? opening(moment(run.startedAt)) : item.name}
        </Text>
        {item === undefined ? null : (
          <Text className="text-base text-foreground-muted">{withheld(item.title)}</Text>
        )}
        <Text
          accessibilityLiveRegion="polite"
          textRole="footnote"
          className={cn(
            "font-yunoo-medium",
            state.isWrong ? "text-danger-foreground" : "text-foreground-muted",
          )}
        >
          {state.text}
        </Text>
        {news.map((text) => (
          <Text key={text} textRole="footnote" className="pt-1 text-foreground-muted">
            {text}
          </Text>
        ))}
      </View>
      <View>
        <Row
          tone={TONES[trigger.state]}
          name={triggerText(graph.trigger).name}
          aside={item?.name ?? null}
          time={time(run.startedAt)}
          isLast={steps.length === 0}
        >
          {trigger.state === "failed" ? card(null, trigger) : null}
        </Row>
        {steps.map(({ step, ran }, at) => {
          const touched = touchedBy(step, detail, addressOf(step, results));
          const other =
            touched === undefined || touched.url === item?.url ? null : itemName(touched);
          const endedAt = ran.failed?.endedAt ?? ran.main?.endedAt ?? null;
          return (
            <Row
              key={step.id}
              tone={
                // A delay is the run's own doing: nothing is asked of anyone.
                ran.state === "waiting" && step.type === "wait" ? "working" : TONES[ran.state]
              }
              name={stepName(step)}
              aside={
                [other, aside(step, ran, away?.step === step.id ? away.machine : null)]
                  .filter((text) => text !== null)
                  .join(", ") || null
              }
              time={endedAt === null ? null : time(endedAt)}
              isLast={at === steps.length - 1}
            >
              {ran.state === "failed" ? (
                card(step, ran)
              ) : (
                <StepNews {...props} bots={bots} results={results} step={step} ran={ran} />
              )}
            </Row>
          );
        })}
      </View>
      {run.status !== "paused" || failed !== null ? null : (
        <ResumeRun
          environmentId={environmentId}
          run={run}
          isAway={isAway}
          onRefresh={props.onRefresh}
        />
      )}
      {isOver || failed !== null ? null : (
        <StopRun
          environmentId={environmentId}
          run={run}
          isAtWork={isAtWork}
          latest={latest}
          isAway={isAway}
          onStopped={() => setStopAsked(true)}
          onRefresh={props.onRefresh}
        />
      )}
    </ScreenScrollView>
  );
}

const isGone = Schema.is(AutomationRunError);
const isDeleted = Schema.is(AutomationNotFoundError);

/** One run of an automation, step by step, and what to do where it stopped. */
export function AutomationRunScreen({ route }: StaticScreenProps<AutomationRunParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const { runId } = route.params;
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const automationId = AutomationId.make(route.params.automationId);
  const machine = useEnvironmentAutomations(environmentId);
  const list = machine?.kind === "listed" ? machine.list : undefined;
  const name = list?.automations.find((each) => each.id === automationId)?.name;
  const canRead = list !== undefined;
  const source = useEnvironmentQuery(
    canRead
      ? automationEnvironment.run({ environmentId, input: { id: automationId, runId } })
      : null,
  );
  const steps = useRunDetail(environmentId, runId);
  const wasDeleted = isDeleted(source.failure);
  const cannotBeRead = isAutomationUnreadable(source.failure);
  const isOver = wasDeleted || isGone(source.failure) || cannotBeRead;
  const unread = [source, steps].filter((query) => query.error !== null);
  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={name ?? gt`The automation`}
        subtitle={machine?.label ?? null}
        onBack={() => {
          if (navigation.canGoBack()) navigation.goBack();
        }}
      />
      {machine === null ? (
        <Message
          text={gt`It was deleted, or it is on an environment this app is not connected to.`}
        />
      ) : machine.kind !== "listed" ? (
        <AutomationsNotListed machine={machine} />
      ) : !wasDeleted && source.data !== null && steps.detail !== null ? (
        <RunBody
          key={`${environmentId}/${automationId}/${runId}`}
          environmentId={environmentId}
          automationId={automationId}
          source={source.data}
          detail={steps.detail}
          services={list?.services}
          machine={machine.label}
          isAway={machine.isAway}
          onRefresh={steps.refresh}
        />
      ) : unread.length === 0 ? (
        <View className="flex-1 items-center justify-center">
          <AppActivityIndicator />
        </View>
      ) : (
        <Message
          text={
            wasDeleted
              ? gt`This automation was deleted.`
              : cannotBeRead
                ? [
                    gt`The version of the automation this run follows can no longer be read, so its steps cannot be shown.`,
                    // It went on by those steps: with none to read, nothing does it.
                    ...(steps.detail?.run.endedAt === null
                      ? [
                          gt`The run cannot go on.`,
                          gt`If the Yunoo it runs on is not up to date, update it first: that may be enough.`,
                        ]
                      : []),
                  ].join(" ")
                : isOver
                  ? gt`This run is no longer kept.`
                  : gt`This run could not be read.`
          }
        >
          {cannotBeRead && steps.detail?.run.endedAt === null ? (
            <StopUnreadRun
              key={runId}
              environmentId={environmentId}
              run={steps.detail.run}
              isAway={machine.isAway}
              onRefresh={steps.refresh}
            />
          ) : null}
          {isOver ? null : (
            <Button
              size="compact"
              label={gt`Try again`}
              onPress={() => unread.forEach((query) => query.refresh())}
            />
          )}
        </Message>
      )}
    </View>
  );
}

/** Stops a run whose steps cannot be read. */
function StopUnreadRun(props: {
  readonly environmentId: EnvironmentId;
  readonly run: WorkflowRunDetail["run"];
  readonly isAway: boolean;
  readonly onRefresh: () => void;
}) {
  const { run } = props;
  const latest = useRef(run);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a question asked before a change reads the run as it is once answered
  useEffect(() => {
    latest.current = run;
  }, [run]);
  return (
    <StopRun
      {...props}
      // The step it waits on is not known: it may be a workflow that goes on by itself.
      isAtWork={isWorkflowAtWork(run, true)}
      latest={latest}
      onStopped={() => {}}
    />
  );
}

function Message(props: { readonly text: string; readonly children?: ReactNode }) {
  return (
    <View className="flex-1 items-center justify-center gap-4 px-8">
      <Text accessibilityRole="alert" className="text-center text-base text-foreground-muted">
        {props.text}
      </Text>
      {props.children}
    </View>
  );
}
