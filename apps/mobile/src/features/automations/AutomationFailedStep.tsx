import { useAtomValue } from "@effect/atom-react";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  workflowNotDoneText,
  isMachineInDoubt,
  workflowPauseNote,
  workflowResumeInput,
  workflowRunShown,
} from "@yunoo/client-runtime/workflows";
import {
  type AutomationId,
  AutomationRpcError,
  type AutomationRunSource,
  type AutomationStep,
  type EnvironmentId,
  EnvironmentAuthorizationError,
  WorkflowRequestError,
  type WorkflowRunDetail,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { automationEnvironment } from "../../state/automations";
import { ENVIRONMENT_REQUEST_INTERRUPTED } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Card } from "../workflows/WorkflowStepCard";
import { serviceName } from "./AutomationIcon";
import { addressOf, type Results, written } from "./automationInfos";
import { itemName } from "./automationBotRun";
import { doneSteps, type RanStep, touchedBy } from "./automationRun.logic";
import { useFailureText, useMoments } from "./automationRunText";
import { type ChangeDraft, type StepDraft, useStepFix } from "./AutomationStepFix";
import { botOf, type StepBots } from "./automationStepText";
import { useConjunction, useWithheldText } from "./automationText";

/** Causes Yunoo found by itself: nothing answered more than its sentence says. */
const SAID_IN_FULL: ReadonlySet<string> = new Set([
  "notConnected",
  "missingProject",
  "missingState",
  "missingWorkflow",
  "notANumber",
  "notApproved",
  "newCommits",
  "unverified",
  "unsupported",
  "maybeStarted",
  "mayStillWork",
  "agentCut",
  "agentMachineOff",
  "agentThreadGone",
  "agentThreadMoved",
]);

/** The server answered no. After anything else, what was asked may have been done. */
const isRefusal = Schema.is(
  Schema.Union([AutomationRpcError, WorkflowRequestError, EnvironmentAuthorizationError]),
);

type Asked = "done" | "resume" | "stop";

const HERE = { correctsHere: true };

/** The text a step was to write; empty for one that writes none. */
const wasToWrite = (step: AutomationStep, results: Results): string => {
  switch (step.type) {
    case "notify":
      return written(step.message, results);
    case "approval":
      return written(step.question, results);
    case "prompt":
      return step.prompt ?? "";
    case "issue":
      return step.action === "comment"
        ? written(step.body, results)
        : step.action === "create"
          ? [written(step.issueTitle, results), written(step.body, results)]
              .filter((text) => text.trim() !== "")
              .join("\n\n")
          : "";
    case "pullRequest":
      return step.action === "comment" ? written(step.body, results) : "";
    default:
      return "";
  }
};

/** Why the run stopped on a step, and what to do: correct it, resume there, or stop the run. */
export function AutomationFailedStep(props: {
  readonly environmentId: EnvironmentId;
  readonly automationId: AutomationId;
  readonly source: AutomationRunSource;
  readonly detail: WorkflowRunDetail;
  readonly results: Results;
  readonly bots: StepBots;
  /** The step, or null for what started the run. */
  readonly step: AutomationStep | null;
  readonly ran: RanStep;
  /** The machine does not answer: nothing can be sent to it. */
  readonly isAway: boolean;
  /** What the person changed of the step so far: kept when the run fails there once more. */
  readonly draft: StepDraft | undefined;
  readonly onDraft: ChangeDraft;
  /** The run goes on: what was typed for it was sent, or is no longer of use. */
  readonly onResumed: () => void;
  /** Reads the run again. */
  readonly onRefresh: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const names = useConjunction();
  const withheld = useWithheldText();
  const failureText = useFailureText();
  const { moment } = useMoments();
  const { detail, environmentId, isAway, results, source, step } = props;
  const { run } = detail;
  const { failed } = props.ran;
  const failure = failed?.failure;
  const mayResume = useAtomValue(serverEnvironment.resumeWorkflowRun.permissionAtom(environmentId));
  const mayStop = useAtomValue(serverEnvironment.cancelWorkflowRun.permissionAtom(environmentId));
  const resume = useAtomCommand(serverEnvironment.resumeWorkflowRun, { reportFailure: false });
  const stop = useAtomCommand(serverEnvironment.cancelWorkflowRun, { reportFailure: false });
  const fixStep = useAtomCommand(automationEnvironment.fixStep, { reportFailure: false });
  const [showsRaw, setShowsRaw] = useState(false);
  const [busy, setBusy] = useState<Asked | null>(null);
  /** The pause something was done about: the run as it is since then is on its way here. */
  const [settled, setSettled] = useState<{ readonly what: Asked; readonly at: string } | null>(
    null,
  );
  // Taken in the handler itself: a second tap can land before the buttons show it.
  const acting = useRef(false);

  const isPaused = run.status === "paused";
  const note = isPaused ? workflowPauseNote(failure, m, HERE) : null;
  const choices = note?.choices ?? null;
  const fix = useStepFix({
    environmentId,
    automationId: props.automationId,
    run,
    step: !isAway && failure?.fixable === true ? step : null,
    isStateGone: failure?.code === "missingState",
    draft: props.draft,
    onDraft: props.onDraft,
  });

  const { item } = source;
  const address = step === null ? undefined : addressOf(step, results);
  const touched = step === null ? undefined : touchedBy(step, detail, address);
  const isOnTrigger = step === null || (address !== undefined && address === item?.url);
  const files = step?.type === "issue" && step.action === "create";
  /** What the step was to write on; null when it is not known, and for a new issue. */
  const on = files
    ? null
    : touched !== undefined
      ? itemName(touched)
      : isOnTrigger
        ? (item?.name ?? null)
        : null;
  const url = touched?.url ?? (isOnTrigger ? item?.url : address);
  const service = serviceName(failure?.service ?? "");
  const before = doneSteps(source.graph, detail);
  const restingBots = before.flatMap((each) =>
    each.type === "bot" ? (botOf(props.bots, each)?.bot.name ?? []) : [],
  );
  const raw = SAID_IN_FULL.has(failure?.code ?? "") ? "" : (failed?.detail ?? "").trim();
  const text = (failure?.writes ?? (step === null ? "" : wasToWrite(step, results))).trim();
  const why = [
    ...(step === null ? [failureText.unreadTrigger(item?.name ?? null)] : []),
    ...(failureText.isExplained(failure) || (step !== null && note?.isDoubt !== true)
      ? [failureText.long(failure)]
      : []),
    ...(failure?.code === "disconnected"
      ? [gt`Reconnect it on a computer, then resume here.`]
      : []),
    ...(run.resumesAt === null
      ? []
      : [gt`It tries again by itself ${{ when: moment(run.resumesAt) }}.`]),
  ].join(" ");

  const act = async (what: Asked, work: () => Promise<void>) => {
    if (acting.current) return;
    acting.current = true;
    setBusy(what);
    await work();
    acting.current = false;
    setBusy(null);
  };
  /** After an answer or none: what the run is now is read again, whatever came of it. */
  const over = (what: Asked, result: AtomCommandResult<unknown, unknown>) => {
    props.onRefresh();
    if (result._tag === "Success") {
      if (what !== "stop") props.onResumed();
      return setSettled({ what, at: run.updatedAt });
    }
    const asked = what === "stop" ? "stop" : "resume";
    const title = asked === "resume" ? gt`The run was not resumed` : gt`The run was not stopped`;
    const error = squashAtomCommandFailure(result);
    const told = workflowNotDoneText(asked, error, m);
    if (told !== null) return Dialog.alert(title, told);
    // Sent and never answered, it may have been done: asked again, it is not done a second time.
    if (isAtomCommandInterrupted(result) || !isRefusal(error)) {
      return Dialog.alert(
        gt`No answer came`,
        `${m(ENVIRONMENT_REQUEST_INTERRUPTED)} ${gt`Look at where the run is before you try again.`}`,
      );
    }
    Dialog.alert(title, error.message);
  };
  const resumeHere = (isStepDone: boolean) =>
    act(isStepDone ? "done" : "resume", async () => {
      if (fix === null || fix.changed === null || step === null || isStepDone) {
        return over(
          isStepDone ? "done" : "resume",
          await resume({ environmentId, input: workflowResumeInput(run, note, isStepDone) }),
        );
      }
      const result = await fixStep({
        environmentId,
        input: {
          id: props.automationId,
          runId: run.runId,
          pausedAt: run.updatedAt,
          step: step.id,
          values: fix.changed,
        },
      });
      if (result._tag === "Success" && result.value.problems.length > 0) {
        return fix.refused(result.value.problems);
      }
      over("resume", result);
    });
  /** What stopping the run here loses, as a sentence; null when nothing is. */
  const lost = isMachineInDoubt(failure)
    ? (note?.outcome ?? null)
    : failure?.unsure === true
      ? gt`${{ service: service || gt`The service` }} may have done this step already, and Yunoo will not check.`
      : text !== ""
        ? on === null
          ? gt`The text it was going to write is not written.`
          : gt`What it was going to write on ${{ item: on }} is not written.`
        : restingBots.length > 0
          ? gt`The steps after it do not use what ${{ bots: names(restingBots) }} answered.`
          : null;
  const stopHere = () =>
    act("stop", async () => {
      const sure = await new Promise<boolean>((resolve) =>
        Dialog.alert(
          gt`Stop this run here?`,
          [...(lost === null ? [] : [lost]), gt`A stopped run cannot be resumed.`].join(" "),
          [
            { text: gt`Cancel`, style: "cancel", onPress: () => resolve(false) },
            { text: gt`Stop here`, style: "destructive", onPress: () => resolve(true) },
          ],
          { cancelable: true, onDismiss: () => resolve(false) },
        ),
      );
      if (sure) over("stop", await stop({ environmentId, input: workflowRunShown(run) }));
    });

  const doing = busy ?? (settled?.at === run.updatedAt ? settled.what : null);
  const waits = doing !== null || isAway;
  const cannotResume = waits || !mayResume || run.retired;
  const doneHere = choices !== null && (
    <Button
      fullWidth
      tone="primary"
      label={choices.done}
      disabled={cannotResume}
      loading={doing === "done"}
      onPress={() => void resumeHere(true)}
    />
  );
  return (
    <Card tone="failed">
      <View className="gap-3">
        {why === "" ? null : <Text className="text-base text-foreground">{why}</Text>}
        {note === null || failure?.code === "refused" ? null : (
          <Text className="text-base text-foreground">{note.text}</Text>
        )}
        {note === null || note.said === null ? null : (
          <Text className="text-base text-foreground">{withheld(note.said)}</Text>
        )}
        {url === undefined || !/^https?:\/\//i.test(url) ? null : (
          <Text
            accessibilityRole="link"
            onPress={() => void tryOpenWebLink(url)}
            className="py-1 text-base text-primary-text"
          >
            {on === null
              ? gt`Open`
              : service === ""
                ? gt`Open ${{ item: on }}`
                : gt`Open ${{ item: on }} in ${{ service }}`}
          </Text>
        )}
        {fix !== null ? (
          fix.fields
        ) : text === "" ? null : (
          <View className="gap-1.5">
            <Text textRole="footnote" className="font-yunoo-medium text-foreground-secondary">
              {on === null
                ? gt`What the step was going to write`
                : gt`What the step was going to write on ${{ item: on }}`}
            </Text>
            <Text textRole="footnote" className="rounded-xl bg-input px-3.5 py-3 text-foreground">
              {withheld(text)}
            </Text>
          </View>
        )}
        {raw === "" ? null : (
          <View className="gap-1">
            <Button
              size="compact"
              tone="text"
              label={showsRaw ? gt`Hide the technical details` : gt`Technical details`}
              onPress={() => setShowsRaw(!showsRaw)}
            />
            {showsRaw ? (
              <Text selectable textRole="footnote" className="text-foreground-muted">
                {withheld(raw)}
              </Text>
            ) : null}
          </View>
        )}
        {!isPaused ? null : (
          <View className="gap-2.5">
            {doneHere}
            <Button
              fullWidth
              tone={choices === null ? "primary" : "secondary"}
              label={choices?.again ?? gt`Resume at this step`}
              disabled={cannotResume || fix?.mustWait === true}
              loading={doing === "resume"}
              onPress={() => void resumeHere(false)}
            />
            <Button
              fullWidth
              tone={choices === null ? "secondary" : "text"}
              label={gt`Stop here`}
              disabled={waits || !mayStop}
              loading={doing === "stop"}
              onPress={() => void stopHere()}
            />
            {run.retired ? (
              <Text textRole="footnote" className="text-foreground-muted">
                {gt`This run cannot be resumed: the version of the automation it follows is not loaded.`}
              </Text>
            ) : before.length === 0 || choices !== null ? null : (
              <Text textRole="footnote" className="text-foreground-muted">
                {gt`${plural(
                  { count: before.length },
                  {
                    one: "The step before it will not be done again.",
                    other: part`The ${{ count: before.length }} steps before it will not be done again.`,
                  },
                )}`}
              </Text>
            )}
          </View>
        )}
      </View>
    </Card>
  );
}
