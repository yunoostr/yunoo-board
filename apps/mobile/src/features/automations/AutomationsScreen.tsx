import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentAutomation } from "@yunoo/client-runtime/state/automations";
import {
  automationHold,
  automationsByBot,
  filterAutomationsByBot,
  needsChange,
} from "@yunoo/client-runtime/state/automations-by-bot";
import type { AutomationSummary } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { cn } from "../../lib/cn";
import {
  automationEnvironment,
  type EnvironmentAutomations,
  isPausedAutomation,
  useAutomations,
  useAutomationWaits,
} from "../../state/automations";
import { useKnownBots } from "../../state/bot-directory";
import { useMachineCodeWorkflows } from "../../state/code-workflows";
import { useHiddenInDemo } from "../../state/demo";
import { automationInbox, useWaitingApprovals } from "../../state/automation-inbox";
import { useEnvironmentQuery } from "../../state/query";
import { useConnectionsReady } from "../../state/workspace";
import { useActiveScheduledTaskCount } from "../more/useMoreCounts";
import { AutomationIcon } from "./AutomationIcon";
import { useApprovalLine, useAutomationLine, useHoldLine } from "./automationLine";
import { AutomationsNotListed, AutomationsUnread } from "./AutomationNotices";
import { AutomationPublishAgain } from "./AutomationPublishAgain";
import { AutomationsByBot, type UnderHeading } from "./AutomationsByBot";
import { AutomationsPauseAll } from "./AutomationsPauseAll";
import { CodeWorkflowRows, codeOf, useHasFilesToAllow } from "./CodeWorkflowRows";

type Show = "all" | "active" | "paused";

const isShown = (automation: AutomationSummary, show: Show) =>
  show === "all" || (show === "active" ? automation.enabled : isPausedAutomation(automation));

/** Its state in words, so it reads without its colour. */
export function useAutomationState() {
  const gt = useGT();
  return (automation: AutomationSummary): string =>
    automation.enabled && automation.cannotStart !== undefined
      ? gt`Cannot start`
      : automation.publishedVersion === null
        ? gt`Draft`
        : automation.enabled
          ? gt({ context: "the state of one automation" })`Active`
          : gt({ context: "the state of one automation" })`Paused`;
}

function StateWord(props: { readonly automation: AutomationSummary }) {
  const { automation } = props;
  const word = useAutomationState()(automation);
  const isBlocked = automation.enabled && automation.cannotStart !== undefined;
  return (
    <View className="flex-row items-center gap-1.5 pt-0.5">
      {isBlocked || automation.publishedVersion === null ? null : (
        <View
          className={cn(
            "size-1.5 rounded-full",
            automation.enabled ? "bg-adaptive-emerald-600-400" : "border border-foreground-muted",
          )}
        />
      )}
      <Text
        textRole="caption"
        className={isBlocked ? "text-warning-foreground" : "text-foreground-muted"}
      >
        {word}
      </Text>
    </View>
  );
}

function AutomationRow(props: {
  readonly entry: EnvironmentAutomation;
  readonly under?: UnderHeading | undefined;
  /** Its machine does not answer: nothing can be sent to it. */
  readonly isAway: boolean;
  /** Reads the list again. */
  readonly onRefresh: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { entry, under } = props;
  const { automation, environmentId } = entry;
  const approvals = useWaitingApprovals(environmentId, automation.id);
  const mayAnswer = useAtomValue(automationInbox.answer.permissionAtom(environmentId));
  const [oldest] = approvals;
  const lineOf = useAutomationLine();
  const approvalLine = useApprovalLine();
  const holdLine = useHoldLine();
  const hold = automationHold(entry, useAutomationWaits());
  // The run its line is about, which is what a tap opens.
  const held = hold?.by !== "approval" && needsChange(automation) ? null : hold;
  const line =
    oldest !== undefined
      ? approvalLine(oldest)
      : held === null || held.by === "approval"
        ? lineOf(automation)
        : holdLine(entry, held);
  const others = under?.others ?? null;
  const state = useAutomationState()(automation);
  const isToPublish = automation.enabled && automation.cannotStart === "publish";
  const stoppedRunId =
    automation.lastRun?.status === "stopped" && !isToPublish && !isPausedAutomation(automation)
      ? automation.lastRun.runId
      : undefined;
  const runId = hold?.runId ?? stoppedRunId;
  const openRun = (id: string) =>
    navigation.navigate("AutomationRun", { environmentId, automationId: automation.id, runId: id });
  const openAutomation = () =>
    navigation.navigate("Automation", { environmentId, automationId: automation.id });
  const heldRunId = held?.runId;
  return (
    <View className="border-b border-border-subtle">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          automation.name,
          state,
          line.text,
          ...(others === null ? [] : [others]),
        ].join(", ")}
        onPress={() => (heldRunId === undefined ? openAutomation() : openRun(heldRunId))}
        className="flex-row gap-3 px-5 py-3 active:bg-subtle"
      >
        <View className="size-6 items-center justify-center">
          <AutomationIcon trigger={automation.trigger} service={automation.triggerService} />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row flex-wrap items-start justify-between gap-x-3">
            <Text textRole="body" className="min-w-0 shrink text-foreground">
              {under?.name ?? automation.name}
            </Text>
            <StateWord automation={automation} />
          </View>
          <Text
            textRole="footnote"
            className={
              line.tone === "warning" ? "text-warning-foreground" : "text-foreground-muted"
            }
          >
            {others === null ? line.text : `${line.text} · ${others}`}
          </Text>
        </View>
      </Pressable>
      {/* Beside the row, not in it: a screen reader does not reach a button inside a button. */}
      {isToPublish && oldest === undefined ? (
        <View className="pb-3 pl-14 pr-5">
          <AutomationPublishAgain
            environmentId={environmentId}
            automation={automation}
            isAway={props.isAway}
            onHeard={props.onRefresh}
            onPublished={props.onRefresh}
            onUnsure={props.onRefresh}
          />
        </View>
      ) : null}
      {oldest === undefined && runId === undefined ? null : (
        <View className="flex-row flex-wrap gap-2 pb-3 pl-14 pr-5">
          {oldest === undefined ? null : (
            <Button
              size="compact"
              label={
                approvals.length === 1 ? gt`Reply` : gt`Reply (${{ count: approvals.length }})`
              }
              accessibilityLabel={gt`Reply to ${{ automation: automation.name }}`}
              disabled={!mayAnswer}
              onPress={() => navigation.navigate("InboxItem", { environmentId, itemId: oldest.id })}
            />
          )}
          {heldRunId !== undefined ? (
            // The row opens the run that waits, so the automation needs a way of its own.
            <Button
              size="compact"
              label={gt`See the automation`}
              accessibilityLabel={gt`See the automation ${{ automation: automation.name }}`}
              onPress={openAutomation}
            />
          ) : runId === undefined ? null : (
            <Button
              size="compact"
              label={gt`See the run`}
              accessibilityLabel={gt`See the run of ${{ automation: automation.name }}`}
              onPress={() => openRun(runId)}
            />
          )}
        </View>
      )}
    </View>
  );
}

function Machine(props: {
  readonly machine: EnvironmentAutomations;
  readonly isNamed: boolean;
  readonly show: Show;
}) {
  const gt = useGT();
  const { machine, show } = props;
  const listed = useEnvironmentQuery(
    machine.kind === "listed"
      ? automationEnvironment.list({ environmentId: machine.environmentId, input: {} })
      : null,
  );
  // Nothing pauses a workflow written in code: it is among what is active.
  const code = useMachineCodeWorkflows(machine.environmentId);
  const codeCount = codeOf(code).length;
  const hasFilesToAllow = useHasFilesToAllow(machine.environmentId, show === "all" ? code : null);
  const known = useKnownBots();
  const withCode = show !== "paused";
  // Not read, its workflows leave open whether something runs there. "All" says it could not be.
  const codeState = code?.kind === "allowed" ? code.from.state : "read";
  const isCodeAwaited =
    withCode && (codeState === "loading" || (codeState === "unread" && show === "all"));
  const note = (text: string, isWarning = false) => (
    <Text
      textRole="footnote"
      className={cn("px-5 py-3", isWarning ? "text-warning-foreground" : "text-foreground-muted")}
    >
      {text}
    </Text>
  );
  const { environmentId } = machine;
  const byBot = automationsByBot(
    machine.kind === "listed"
      ? machine.list.automations.map((automation) => ({ environmentId, automation }))
      : [],
    known,
  );
  const list = filterAutomationsByBot(byBot, ({ automation }) => isShown(automation, show));
  const hasShown = list.sections.length + list.rest.length > 0;
  const renderRow = (entry: EnvironmentAutomation, under?: UnderHeading) => (
    <AutomationRow
      key={entry.automation.id}
      entry={entry}
      under={under}
      isAway={machine.kind === "listed" && machine.isAway}
      onRefresh={listed.refresh}
    />
  );
  const codeRows = withCode ? (
    <CodeWorkflowRows
      environmentId={environmentId}
      label={machine.label}
      withFiles={show === "all"}
    />
  ) : null;
  // No automation has a bot, or its server is too old to say: a plain list, as before.
  const isPlain = byBot.sections.length === 0;
  return (
    <View>
      {props.isNamed ? (
        <Text
          accessibilityRole="header"
          textRole="caption"
          className="px-5 pb-1 pt-4 font-yunoo-medium text-foreground-muted"
        >
          {machine.label}
        </Text>
      ) : null}
      {machine.kind !== "listed" ? (
        <AutomationsNotListed machine={machine} />
      ) : (
        <>
          {machine.isStale ? (
            <AutomationsUnread environmentId={machine.environmentId} isListed />
          ) : null}
          {machine.isAway
            ? note(gt`${{ machine: machine.label }} is offline. Its items may be out of date.`)
            : machine.list.stopped === true
              ? note(gt`Automations are stopped for now. Yunoo tries again by itself.`, true)
              : null}
          {machine.isAway ? null : (
            <AutomationsPauseAll
              environmentId={machine.environmentId}
              automations={machine.list.automations}
              machine={props.isNamed ? machine.label : undefined}
              hasCode={codeCount > 0}
              onChanged={listed.refresh}
            />
          )}
          {isPlain ? (
            list.rest.map((entry) => renderRow(entry))
          ) : (
            <AutomationsByBot
              environmentId={environmentId}
              list={list}
              code={withCode ? codeOf(code) : []}
              codeRows={codeRows}
              hasFilesToAllow={hasFilesToAllow}
              renderRow={renderRow}
            />
          )}
          {hasShown || (withCode && codeCount > 0) || isCodeAwaited
            ? null
            : machine.list.automations.length + codeCount > 0 || codeState !== "read"
              ? note(gt`No automation matches.`)
              : machine.isStale
                ? null
                : note(
                    gt`Nothing runs yet. Create an automation on a computer, and it shows here.`,
                  )}
        </>
      )}
      {isPlain ? codeRows : null}
    </View>
  );
}

/** The way to the scheduled tasks, until they are automations too. */
function ScheduledTasksRow() {
  const gt = useGT();
  const navigation = useNavigation();
  const active = useActiveScheduledTaskCount();
  if (useHiddenInDemo()("SettingsScheduledTasks")) return null;
  return (
    <View className="px-5 pt-6">
      <ListSection>
        <ListRow
          icon="calendar.badge.clock"
          label={gt`Scheduled tasks`}
          {...(active === null || active === 0
            ? {}
            : {
                detail: gt`${plural({ count: active }, { one: part`${{ count: active }} active`, other: part`${{ count: active }} active` })}`,
              })}
          onPress={() => navigation.navigate("SettingsScheduledTasks")}
        />
      </ListSection>
    </View>
  );
}

/** The automations of every machine: what starts by itself, and how it went. */
export function AutomationsScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const machines = useAutomations();
  const isReady = useConnectionsReady();
  const [show, setShow] = useState<Show>("all");
  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={gt`Automations`}
        onBack={() => {
          if (navigation.canGoBack()) navigation.goBack();
        }}
      />
      {isReady && machines.length === 0 ? (
        <EmptyState
          variant="plain"
          title={gt`No environment connected`}
          detail={gt`Connect an environment to see its automations.`}
        />
      ) : (
        <ScreenScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        >
          <View className="px-5 pb-1 pt-3">
            <SegmentedControl
              options={[
                { value: "all", label: gt({ context: "every automation" })`All` },
                { value: "active", label: gt({ context: "automations that are on" })`Active` },
                {
                  value: "paused",
                  label: gt({ context: "automations that are paused" })`Paused`,
                },
              ]}
              selected={show}
              onSelect={setShow}
              role="tab"
            />
          </View>
          {machines.map((machine) => (
            <Machine
              key={machine.environmentId}
              machine={machine}
              isNamed={machines.length > 1}
              show={show}
            />
          ))}
          <ScheduledTasksRow />
        </ScreenScrollView>
      )}
    </View>
  );
}
