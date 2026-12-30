import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import type { EnvironmentAutomation } from "@yunoo/client-runtime/state/automations";
import { automationHold } from "@yunoo/client-runtime/state/automations-by-bot";
import {
  AutomationId,
  type AutomationListResult,
  type AutomationSummary,
  EnvironmentId,
} from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { AutomationHistory } from "../../features/automations/AutomationHistory";
import { useAutomationLine, useHoldLine } from "../../features/automations/automationLine";
import { AutomationsNotListed } from "../../features/automations/AutomationNotices";
import { AutomationPublishAgain } from "../../features/automations/AutomationPublishAgain";
import { AutomationRunNow } from "../../features/automations/AutomationRunNow";
import { type AutomationParams, useNotice } from "../../features/automations/AutomationScreen";
import { useAutomationState } from "../../features/automations/AutomationsScreen";
import { useStepBots } from "../../features/automations/automationStepText";
import { useWhen } from "../../features/automations/automationText";
import { useAutomationSwitch } from "../../features/automations/useAutomationSwitch";
import {
  automationDetail,
  useAutomationWaits,
  useEnvironmentAutomations,
} from "../../state/automations";
import { useEnvironmentQuery } from "../../state/query";
import { ND } from "../metrics";
import { NdEmptyState } from "../NdEmptyState";
import { NdText } from "../NdText";
import { RowFormSurface } from "../rows/RowFormSurface";
import { AutomationSteps } from "./AutomationSteps";
import { PageFoot } from "./PageFoot";
import { useOwnRights } from "./useOwnRights";

/** What has to be known before the steps: a sentence, with what to do about it under it. */
function Said(props: {
  readonly tone: "warning" | "plain";
  readonly text: string;
  readonly children?: ReactNode;
}) {
  return (
    <View style={{ gap: 10, paddingHorizontal: ND.gutter, paddingBottom: 12 }}>
      <NdText
        size="secondary"
        accessibilityRole={props.tone === "warning" ? "alert" : undefined}
        className={props.tone === "warning" ? "text-nd-attention" : "text-nd-muted"}
      >
        {props.text}
      </NdText>
      {props.children}
    </View>
  );
}

function SeeRun(props: {
  readonly entry: EnvironmentAutomation;
  readonly runId: string | undefined;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { entry, runId } = props;
  return runId === undefined ? null : (
    <Button
      size="compact"
      label={gt`See the run`}
      onPress={() =>
        navigation.navigate("AutomationRun", {
          environmentId: entry.environmentId,
          automationId: entry.automation.id,
          runId,
        })
      }
    />
  );
}

/** Its steps as they run: the published ones, or the draft while nothing is published. */
function Steps(props: {
  readonly environmentId: EnvironmentId;
  readonly automation: AutomationSummary;
}) {
  const gt = useGT();
  const { automation, environmentId } = props;
  const bots = useStepBots(environmentId);
  const ownRights = useOwnRights(environmentId);
  const { data, error, isPending } = useEnvironmentQuery(
    automationDetail({ environmentId, input: { id: AutomationId.make(automation.id) } }),
  );
  const graph =
    data === null ? null : data.publishedVersion === null ? data.draft.graph : data.published;
  if (graph === null) {
    const text =
      data !== null
        ? gt`Its steps can no longer be read`
        : error !== null && !isPending
          ? gt`Its steps could not be read.`
          : gt`Loading…`;
    return <Said tone="plain" text={text} />;
  }
  return (
    <AutomationSteps graph={graph} services={data?.services} bots={bots} ownRights={ownRights} />
  );
}

function OpenedAutomation(props: {
  readonly environmentId: EnvironmentId;
  readonly automation: AutomationSummary;
  readonly list: AutomationListResult;
  readonly machine: string;
  readonly isAway: boolean;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, isAway, list } = props;
  const { asked, current, mayWrite, toggle, heard, published, refresh } =
    useAutomationSwitch(props);
  const when = useWhen();
  const line = useAutomationLine()(current);
  const state = useAutomationState()(current);
  const notice = useNotice()(current);
  const holdLine = useHoldLine();
  const entry = { environmentId, automation: current };
  const hold = automationHold(entry, useAutomationWaits());
  const held =
    hold === null
      ? null
      : hold.by === "approval"
        ? { tone: "plain" as const, text: gt`Waits for your approval` }
        : holdLine(entry, hold);
  const nextRunAt = current.enabled ? (current.nextRunAt ?? null) : null;
  const next = nextRunAt === null ? null : gt`Next time ${{ when: when.upcoming(nextRunAt) }}`;
  // How its last run went, unless the notice says it with more words.
  const last = notice === null && hold === null ? line.text : null;
  const about = [...new Set([next, last])].filter((text) => text !== null && text !== state);
  const isOn = asked ?? current.enabled;
  return (
    <>
      <AppBar
        title={current.name}
        subtitle={state}
        onBack={() => {
          if (navigation.canGoBack()) navigation.goBack();
        }}
        trailing={
          current.publishedVersion === null ? undefined : (
            <ThemedSwitch
              accessibilityLabel={gt`Turn on “${{ name: current.name }}”`}
              // It stands where it was asked to go, and does not say it is there before it is.
              value={isOn}
              disabled={asked !== null || isAway || !mayWrite}
              onValueChange={(enabled) => void toggle(enabled)}
            />
          )
        }
      />
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: 8, paddingBottom: 24 }}
      >
        {isAway ? (
          <Said
            tone="plain"
            text={gt`${{ machine: props.machine }} is offline. Its items may be out of date.`}
          />
        ) : list.stopped === true ? (
          <Said
            tone="warning"
            text={gt`Automations are stopped for now. Yunoo tries again by itself.`}
          />
        ) : null}
        {held === null ? null : (
          <Said {...held}>
            <SeeRun entry={entry} runId={notice === null ? current.lastRun?.runId : undefined} />
          </Said>
        )}
        {notice === null ? null : (
          <Said tone={notice.tone} text={notice.text}>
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
            <SeeRun entry={entry} runId={notice.runId} />
          </Said>
        )}
        {about.length === 0 ? null : <Said tone="plain" text={about.join(" · ")} />}
        <Steps environmentId={environmentId} automation={current} />
      </ScreenScrollView>
      <PageFoot>
        <View className="flex-1">
          <Button
            fullWidth
            label={gt({ context: "the times an automation ran" })`Runs`}
            onPress={() =>
              navigation.navigate("AutomationRuns", { environmentId, automationId: current.id })
            }
          />
        </View>
        <RunNow
          environmentId={environmentId}
          automation={current}
          isAway={isAway || asked !== null || list.stopped === true}
        />
      </PageFoot>
    </>
  );
}

/** Kept in place once it is paused: what was sent before stays told. */
function RunNow(props: {
  readonly environmentId: EnvironmentId;
  readonly automation: AutomationSummary;
  readonly isAway: boolean;
}) {
  const { cannotStart, enabled, publishedVersion } = props.automation;
  const isOffered = enabled && publishedVersion !== null && cannotStart === undefined;
  return (
    <View className={isOffered ? "flex-1" : undefined}>
      <AutomationRunNow {...props} isOffered={isOffered} />
    </View>
  );
}

/** An automation of the list, or why it is not there. */
function useListed(params: AutomationParams) {
  const environmentId = EnvironmentId.make(params.environmentId);
  const machine = useEnvironmentAutomations(environmentId);
  const automation =
    machine?.kind === "listed"
      ? machine.list.automations.find((each) => each.id === params.automationId)
      : undefined;
  return { automation, environmentId, machine };
}

function PlainBar(props: { readonly title: string; readonly subtitle?: string | null }) {
  const navigation = useNavigation();
  return (
    <AppBar
      title={props.title}
      subtitle={props.subtitle ?? null}
      onBack={() => {
        if (navigation.canGoBack()) navigation.goBack();
      }}
    />
  );
}

/** One automation read top to bottom: on or off at the top, its runs and a run now at the end. */
export function AutomationPage({ route }: StaticScreenProps<AutomationParams>) {
  const gt = useGT();
  const { automation, environmentId, machine } = useListed(route.params);
  return (
    <RowFormSurface>
      <View className="flex-1 bg-nd-canvas">
        {machine?.kind === "listed" && automation !== undefined ? (
          <OpenedAutomation
            key={`${environmentId}/${automation.id}`}
            environmentId={environmentId}
            automation={automation}
            list={machine.list}
            machine={machine.label}
            isAway={machine.isAway}
          />
        ) : (
          <>
            <PlainBar title={gt`Automation`} subtitle={machine?.label ?? null} />
            {machine === null || machine.kind === "listed" ? (
              <NdEmptyState>
                {gt`This automation is not here. It was deleted, or it is on an environment this app is not connected to.`}
              </NdEmptyState>
            ) : (
              <AutomationsNotListed machine={machine} />
            )}
          </>
        )}
      </View>
    </RowFormSurface>
  );
}

/** Each time it started, or did not and why, latest first. */
export function AutomationRunsPage({ route }: StaticScreenProps<AutomationParams>) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { automation, environmentId } = useListed(route.params);
  return (
    <RowFormSurface>
      <View className="flex-1 bg-nd-canvas">
        <PlainBar
          title={gt({ context: "the times an automation ran" })`Runs`}
          subtitle={automation?.name ?? null}
        />
        <ScreenScrollView
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        >
          <AutomationHistory
            environmentId={environmentId}
            automationId={AutomationId.make(route.params.automationId)}
          />
        </ScreenScrollView>
      </View>
    </RowFormSurface>
  );
}
