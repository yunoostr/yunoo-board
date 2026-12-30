import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { stuckRunsText } from "@yunoo/client-runtime/workflows";
import {
  AutomationId,
  type AutomationListResult,
  type AutomationSummary,
  EnvironmentId,
} from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { automationDetail, useEnvironmentAutomations } from "../../state/automations";
import { useEnvironmentQuery } from "../../state/query";
import { AutomationHistory } from "./AutomationHistory";
import { AutomationIcon } from "./AutomationIcon";
import { type AutomationLine, useAutomationLine, useTroubleLine } from "./automationLine";
import { AutomationsNotListed } from "./AutomationNotices";
import { AutomationPublishAgain } from "./AutomationPublishAgain";
import { AutomationRunNow } from "./AutomationRunNow";
import { useAutomationState } from "./AutomationsScreen";
import { useHeldText, useReleasingText, useWhen } from "./automationText";
import { useTriggerText } from "./automationTriggerText";
import { useAutomationSwitch } from "./useAutomationSwitch";

export type AutomationParams = {
  readonly environmentId: string;
  readonly automationId: string;
};

interface Notice extends AutomationLine {
  /** The run it is about, to open it. */
  readonly runId?: string | undefined;
}

/** What its owner has to know before anything else, under the switch; null when all is well. */
export function useNotice() {
  const gt = useGT();
  const trouble = useTroubleLine();
  const held = useHeldText();
  const releasing = useReleasingText();
  const m = useMessages();
  return (automation: AutomationSummary): Notice | null => {
    const { cannotStart, enabled, problem } = automation;
    // Turned on, it still would not start: said while it is paused too.
    if (cannotStart === "unreadable") {
      return {
        tone: "warning",
        text: [
          gt`Its steps can no longer be read, so it cannot start, nor be changed.`,
          gt`If the Yunoo it runs on is not up to date, update it first: that may be enough.`,
          gt`Otherwise, you can delete it on a computer and make it again.`,
        ].join(" "),
      };
    }
    if (cannotStart !== undefined) {
      const isAsItIs = cannotStart === "publish";
      const why = isAsItIs
        ? enabled
          ? gt`This automation cannot start.`
          : gt`This automation cannot start, even turned on.`
        : enabled
          ? gt`This automation cannot start. Change its steps, then publish it to put it back to work.`
          : gt`This automation cannot start, even turned on, until you change its steps and publish it.`;
      const heldStarts = automation.heldStarts ?? 0;
      return {
        tone: "warning",
        text: [
          why,
          // Nobody can read the version that ran: a newer Yunoo may.
          ...(isAsItIs
            ? [
                gt`If the Yunoo it runs on is not up to date, update it first: that may be enough.`,
                gt`Otherwise, publish it again.`,
              ]
            : []),
          ...(heldStarts === 0 ? [] : [releasing.waiting(heldStarts)]),
        ].join(" "),
      };
    }
    const text = stuckRunsText(automation, m);
    const stuck: Notice | null =
      text === null ? null : { tone: "warning", text, runId: automation.stuckRuns?.runIds[0] };
    if (
      stuck !== null &&
      enabled &&
      cannotStart === undefined &&
      problem !== "disconnected" &&
      problem !== "missingTool"
    ) {
      return stuck;
    }
    // As many kept as it can: it reads nothing meanwhile, which goes before how its last run went.
    if (
      enabled &&
      cannotStart === undefined &&
      automation.queueFull === undefined &&
      automation.heldFull === true &&
      (automation.heldStarts ?? 0) > 0 &&
      problem !== "disconnected" &&
      problem !== "missingTool"
    ) {
      return { tone: "plain", text: releasing.full(automation) };
    }
    const wrong = trouble(automation, true);
    if (wrong !== null) return wrong;
    const run = automation.lastRun ?? null;
    if (automation.enabled && run?.status === "stopped") {
      const step = run.failedStep ?? "";
      return {
        tone: "warning",
        text:
          step === ""
            ? gt`It is on, but its last run stopped: a step failed.`
            : gt`It is on, but its last run stopped: the step “${{ step }}” failed.`,
        runId: run.runId,
      };
    }
    if (automation.enabled && run?.status === "unfinished") {
      return {
        tone: "warning",
        text: gt`Its last prompt was sent, but the agent did not finish.`,
        runId: run.runId,
      };
    }
    // Paused, they hold nothing back: what waits for its owner goes first.
    if ((automation.heldStarts ?? 0) === 0) return stuck;
    return automation.enabled
      ? { tone: "plain", text: releasing.full(automation) }
      : { tone: "warning", text: held(automation) };
  };
}

function Trigger(props: {
  readonly environmentId: EnvironmentId;
  readonly automation: AutomationSummary;
}) {
  const gt = useGT();
  const { automation, environmentId } = props;
  const detail = useEnvironmentQuery(
    automationDetail({ environmentId, input: { id: AutomationId.make(automation.id) } }),
  );
  const { data } = detail;
  const textOf = useTriggerText(environmentId, data?.services);
  // What runs is the published one. The draft says it only while nothing is published.
  const graph =
    data === null ? null : data.publishedVersion === null ? data.draft.graph : data.published;
  if (graph === null) {
    return (
      <ListSection title={gt`What starts it`}>
        <ListRowLayout
          label={
            data !== null
              ? gt`It can no longer be read`
              : detail.error !== null && !detail.isPending
                ? gt`What starts it could not be read.`
                : "…"
          }
        />
      </ListSection>
    );
  }
  const { line, name, service } = textOf(graph.trigger);
  return (
    <ListSection title={gt`What starts it`}>
      <ListRowLayout
        leading={
          <AutomationIcon
            trigger={graph.trigger?.type ?? "manual"}
            service={service ?? automation.triggerService}
          />
        }
        label={name}
        {...(line === "" ? {} : { description: line })}
      />
    </ListSection>
  );
}

function AutomationBody(props: {
  readonly environmentId: EnvironmentId;
  readonly automation: AutomationSummary;
  readonly list: AutomationListResult;
  readonly machine: string;
  readonly isAway: boolean;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { environmentId, isAway, list } = props;
  const { asked, current, mayWrite, toggle, heard, published, refresh } =
    useAutomationSwitch(props);
  const when = useWhen();
  const line = useAutomationLine()(current);
  const state = useAutomationState()(current);
  const notice = useNotice()(current);
  const nextRunAt = current.enabled ? (current.nextRunAt ?? null) : null;
  const description =
    nextRunAt !== null
      ? gt`Next time ${{ when: when.upcoming(nextRunAt) }}`
      : notice !== null
        ? undefined
        : line.text;
  const row = { label: state, ...(description === undefined ? {} : { description }) };
  const runId = notice?.runId;
  return (
    <ScreenScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
    >
      <View className="gap-4 px-5 pb-6 pt-3">
        {isAway ? (
          <Text accessibilityRole="alert" textRole="footnote" className="text-foreground-muted">
            {gt`${{ machine: props.machine }} is offline. Its items may be out of date.`}
          </Text>
        ) : list.stopped === true ? (
          <Text accessibilityRole="alert" textRole="footnote" className="text-warning-foreground">
            {gt`Automations are stopped for now. Yunoo tries again by itself.`}
          </Text>
        ) : null}
        <View className="gap-2">
          <ListSection>
            {current.publishedVersion === null ? (
              <ListRowLayout {...row} />
            ) : (
              <ListToggleRow
                {...row}
                // It stands where it was asked to go, and does not say it is there before it is.
                value={asked ?? current.enabled}
                disabled={asked !== null || isAway || !mayWrite}
                onValueChange={(enabled) => void toggle(enabled)}
              />
            )}
          </ListSection>
          {notice === null ? null : (
            <Text
              textRole="footnote"
              className={
                notice.tone === "warning"
                  ? "px-2 text-warning-foreground"
                  : "px-2 text-foreground-muted"
              }
            >
              {notice.text}
            </Text>
          )}
          {current.cannotStart === "publish" ? (
            <AutomationPublishAgain
              environmentId={environmentId}
              automation={current}
              isAway={isAway}
              onHeard={heard}
              onPublished={published}
              onUnsure={refresh}
            />
          ) : null}
          {runId === undefined ? null : (
            <Button
              size="compact"
              label={gt`See the run`}
              onPress={() =>
                navigation.navigate("AutomationRun", {
                  environmentId,
                  automationId: current.id,
                  runId,
                })
              }
            />
          )}
        </View>
        <Trigger environmentId={environmentId} automation={current} />
        <AutomationRunNow
          environmentId={environmentId}
          automation={current}
          isOffered={
            current.enabled &&
            current.publishedVersion !== null &&
            current.cannotStart === undefined
          }
          isAway={isAway || asked !== null || list.stopped === true}
        />
      </View>
      <AutomationHistory
        environmentId={environmentId}
        automationId={AutomationId.make(current.id)}
      />
    </ScreenScrollView>
  );
}

/** One automation: whether it is on, what starts it, and each time it did. */
export function AutomationScreen({ route }: StaticScreenProps<AutomationParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const machine = useEnvironmentAutomations(environmentId);
  const automation =
    machine?.kind === "listed"
      ? machine.list.automations.find((each) => each.id === route.params.automationId)
      : undefined;
  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={automation?.name ?? gt`Automation`}
        subtitle={machine?.label ?? null}
        onBack={() => {
          if (navigation.canGoBack()) navigation.goBack();
        }}
      />
      {machine?.kind === "listed" && automation !== undefined ? (
        <AutomationBody
          key={`${environmentId}/${automation.id}`}
          environmentId={environmentId}
          automation={automation}
          list={machine.list}
          machine={machine.label}
          isAway={machine.isAway}
        />
      ) : machine === null || machine.kind === "listed" ? (
        <EmptyState
          variant="plain"
          title={gt`This automation is not here`}
          detail={gt`It was deleted, or it is on an environment this app is not connected to.`}
        />
      ) : (
        <AutomationsNotListed machine={machine} />
      )}
    </View>
  );
}
