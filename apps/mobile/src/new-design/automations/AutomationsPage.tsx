import { useNavigation } from "@react-navigation/native";
import type { EnvironmentAutomation } from "@yunoo/client-runtime/state/automations";
import {
  automationBots,
  automationHold,
  findBot,
  needsChange,
} from "@yunoo/client-runtime/state/automations-by-bot";
import { isInOpenSpace, spaceRefOfBot } from "@yunoo/client-runtime/state/open-space";
import type { AutomationSummary, EnvironmentId } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BotFace } from "../../components/BotFace";
import { AppBar } from "../../components/ui/AppBar";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { AutomationIcon } from "../../features/automations/AutomationIcon";
import {
  type AutomationLine,
  useApprovalLine,
  useAutomationLine,
  useHoldLine,
} from "../../features/automations/automationLine";
import {
  AutomationsNotListed,
  AutomationsUnread,
} from "../../features/automations/AutomationNotices";
import { useOpening } from "../../features/automations/automationRunText";
import { AutomationsPauseAll } from "../../features/automations/AutomationsPauseAll";
import { useWhen } from "../../features/automations/automationText";
import { CodeIcon, codeOf, CodeWorkflowRows } from "../../features/automations/CodeWorkflowRows";
import { useCodeWorkflowLine } from "../../features/automations/codeWorkflowText";
import { useNamedBot } from "../../features/inbox/AutomationAnswersAhead";
import { useActiveScheduledTaskCount } from "../../features/more/useMoreCounts";
import { useAutomationInbox } from "../../state/automation-inbox";
import {
  automationEnvironment,
  type EnvironmentAutomationProposal,
  type EnvironmentAutomations,
  isPausedAutomation,
  useActiveAutomationCount,
  useAutomationProposals,
  useAutomations,
  useAutomationWaits,
} from "../../state/automations";
import { useKnownBots } from "../../state/bot-directory";
import { useMachineCodeWorkflows } from "../../state/code-workflows";
import { useHiddenInDemo } from "../../state/demo";
import { useEnvironmentQuery } from "../../state/query";
import { useSpaceView } from "../../state/spaces";
import { useConnectionsReady } from "../../state/workspace";
import { IconTile } from "../inbox/InboxFace";
import { ND } from "../metrics";
import { NdEmptyState } from "../NdEmptyState";
import { NdRow, NdSectionTitle } from "../NdRow";
import { NdText } from "../NdText";
import { RowFormSurface } from "../rows/RowFormSurface";
import { useIsInboxEntryHere } from "../spaces/space-inbox";

/** The first bot it wakes, or what starts it when it wakes none that is known here. */
function AutomationFace(props: { readonly entry: EnvironmentAutomation }) {
  const known = useKnownBots();
  const { automation } = props.entry;
  const found = (automationBots(props.entry) ?? [])
    .map((ref) => findBot(known, ref))
    .find(({ state }) => state === "known");
  return found?.state === "known" ? (
    <BotFace
      environmentId={found.environmentId}
      bot={found.bot}
      mood="idle"
      size={ND.rowFace}
      smallBadge
    />
  ) : (
    <IconTile size={ND.rowFace}>
      <AutomationIcon trigger={automation.trigger} service={automation.triggerService} />
    </IconTile>
  );
}

/** What starts one that has no time of its own: "For each new issue". */
function useStartedBy() {
  const gt = useGT();
  return ({ trigger }: AutomationSummary): string | null => {
    switch (trigger) {
      case "manual":
        return gt`When you start it`;
      case "issueOpened":
        return gt`For each new issue`;
      case "issueChanged":
        return gt`Each time an issue changes`;
      case "pullRequestOpened":
        return gt`For each new pull request`;
      case "webhook":
        return gt`When a service calls it`;
      default:
        return null;
    }
  };
}

/** The line under a name: what is wrong or going on, else when it starts next. */
function useRowLine() {
  const gt = useGT();
  const when = useWhen();
  const opening = useOpening();
  const lineOf = useAutomationLine();
  const holdLine = useHoldLine();
  const startedBy = useStartedBy();
  const waits = useAutomationWaits();
  return (entry: EnvironmentAutomation): AutomationLine => {
    const { automation } = entry;
    const line = lineOf(automation);
    if (automation.enabled && automation.cannotStart !== undefined) return line;
    const hold = automationHold(entry, waits);
    if (hold?.by === "approval") return { tone: "plain", text: gt`Waits for your approval` };
    if (hold !== null && !needsChange(automation)) return holdLine(entry, hold);
    if (line.tone === "warning" || !automation.enabled) return line;
    const status = automation.lastRun?.status;
    const isGoing = status === "running" || status === "waiting" || status === "paused";
    if (isGoing || (automation.heldStarts ?? 0) > 0 || automation.queueFull !== undefined) {
      return line;
    }
    const next = automation.nextRunAt ?? null;
    if (next !== null) return { tone: "plain", text: opening(when.upcoming(next)) };
    const by = startedBy(automation);
    return by === null ? line : { tone: "plain", text: by };
  };
}

function Subtitle(props: { readonly line: AutomationLine; readonly machine: string | null }) {
  const { line, machine } = props;
  return (
    <NdText
      size="secondary"
      className={line.tone === "warning" ? "mt-px text-nd-attention" : "mt-px text-nd-muted"}
    >
      {machine === null ? line.text : `${line.text} · ${machine}`}
    </NdText>
  );
}

interface Listed extends EnvironmentAutomation {
  /** Said only when there are several machines. */
  readonly machine: string | null;
}

function AutomationRow(props: { readonly entry: Listed }) {
  const navigation = useNavigation();
  const { automation, environmentId, machine } = props.entry;
  const line = useRowLine()(props.entry);
  return (
    <NdRow
      leading={<AutomationFace entry={props.entry} />}
      title={automation.name}
      subtitle={<Subtitle line={line} machine={machine} />}
      onPress={() =>
        navigation.navigate("Automation", { environmentId, automationId: automation.id })
      }
    />
  );
}

/** What a bot prepared: nothing of it runs before its owner agrees. */
function ProposalRow(props: {
  readonly entry: EnvironmentAutomationProposal;
  readonly machine: string | null;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, proposal } = props.entry;
  const found = findBot(useKnownBots(), { environmentId, botId: proposal.botId });
  const bot = found.state === "known" ? found.bot : null;
  const name = bot?.name ?? gt`A bot`;
  return (
    <NdRow
      leading={
        bot === null ? (
          <IconTile size={ND.rowFace}>
            <AutomationIcon trigger={proposal.trigger} />
          </IconTile>
        ) : (
          <BotFace
            environmentId={environmentId}
            bot={bot}
            mood="waiting"
            size={ND.rowFace}
            smallBadge
          />
        )
      }
      title={proposal.name}
      subtitle={
        <Subtitle
          line={{
            tone: "plain",
            text: proposal.isNew
              ? gt`Proposed by ${{ bot: name }}`
              : gt`Change proposed by ${{ bot: name }}`,
          }}
          machine={props.machine}
        />
      }
      onPress={() =>
        navigation.navigate("AutomationProposal", { environmentId, automationId: proposal.id })
      }
    />
  );
}

type ApprovalEntry = ReturnType<typeof useAutomationInbox>["waiting"][number];
type Approval = Extract<ApprovalEntry["item"], { readonly kind: "approval" }>;

/** A run that asks before it goes on. */
function ApprovalRow(props: {
  readonly environmentId: EnvironmentId;
  readonly item: Approval;
  readonly automation: AutomationSummary | undefined;
  readonly machine: string | null;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { automation, environmentId, item } = props;
  const line = useApprovalLine()(item);
  const asker = useNamedBot(environmentId, item.bot);
  return (
    <NdRow
      leading={
        asker === null ? (
          <IconTile size={ND.rowFace}>
            <AutomationIcon trigger={automation?.trigger} service={automation?.triggerService} />
          </IconTile>
        ) : (
          <BotFace
            environmentId={asker.environmentId}
            bot={asker.bot}
            mood="waiting"
            size={ND.rowFace}
            smallBadge
          />
        )
      }
      title={automation?.name ?? gt`An automation`}
      subtitle={<Subtitle line={line} machine={props.machine} />}
      onPress={() => navigation.navigate("InboxItem", { environmentId, itemId: item.id })}
    />
  );
}

/** What a machine has to say before its automations: that it is off, or that they are stopped. */
function MachineNotices(props: {
  readonly machine: EnvironmentAutomations;
  readonly isNamed: boolean;
}) {
  const gt = useGT();
  const { machine } = props;
  const listed = useEnvironmentQuery(
    machine.kind === "listed"
      ? automationEnvironment.list({ environmentId: machine.environmentId, input: {} })
      : null,
  );
  if (machine.kind !== "listed") {
    return (
      <View>
        {props.isNamed ? <NdSectionTitle>{machine.label}</NdSectionTitle> : null}
        <AutomationsNotListed machine={machine} />
      </View>
    );
  }
  const note = machine.isAway
    ? gt`${{ machine: machine.label }} is offline. Its items may be out of date.`
    : machine.list.stopped === true
      ? gt`Automations are stopped for now. Yunoo tries again by itself.`
      : null;
  return (
    <>
      {machine.isStale ? (
        <AutomationsUnread environmentId={machine.environmentId} isListed />
      ) : null}
      {note === null ? null : (
        <NdText
          size="secondary"
          accessibilityRole="alert"
          className={machine.isAway ? "text-nd-muted" : "text-nd-attention"}
          style={{ paddingHorizontal: ND.gutter, paddingVertical: 8 }}
        >
          {note}
        </NdText>
      )}
      {machine.isAway ? null : (
        <PauseAll
          machine={machine}
          part="paused"
          onChanged={listed.refresh}
          isNamed={props.isNamed}
        />
      )}
    </>
  );
}

function PauseAll(props: {
  readonly machine: Extract<EnvironmentAutomations, { readonly kind: "listed" }>;
  readonly part: "paused" | "pause";
  readonly isNamed: boolean;
  readonly onChanged: () => void;
}) {
  const { machine } = props;
  const code = useMachineCodeWorkflows(machine.environmentId);
  return (
    <AutomationsPauseAll
      environmentId={machine.environmentId}
      automations={machine.list.automations}
      machine={props.isNamed ? machine.label : undefined}
      hasCode={codeOf(code).length > 0}
      part={props.part}
      onChanged={props.onChanged}
    />
  );
}

/** The button that pauses all those of a machine, at the end of the page. */
function MachinePause(props: {
  readonly machine: Extract<EnvironmentAutomations, { readonly kind: "listed" }>;
  readonly isNamed: boolean;
}) {
  const { machine } = props;
  const listed = useEnvironmentQuery(
    automationEnvironment.list({ environmentId: machine.environmentId, input: {} }),
  );
  return (
    <View style={{ paddingTop: 12 }}>
      {props.isNamed ? <NdSectionTitle>{machine.label}</NdSectionTitle> : null}
      <PauseAll machine={machine} part="pause" isNamed={props.isNamed} onChanged={listed.refresh} />
    </View>
  );
}

type CodeWorkflow = Parameters<ReturnType<typeof useCodeWorkflowLine>>[0];

/** A workflow written in code: nothing pauses it, so it is among what is active. */
function CodeRow(props: {
  readonly environmentId: EnvironmentId;
  readonly code: CodeWorkflow;
  readonly hasLatestRuns: boolean;
  readonly machine: string | null;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { code, environmentId } = props;
  const line = useCodeWorkflowLine()(code, props.hasLatestRuns);
  const { name } = code.workflow;
  return (
    <NdRow
      leading={
        <IconTile size={ND.rowFace}>
          <CodeIcon />
        </IconTile>
      }
      title={name}
      subtitle={
        <Subtitle
          line={{
            tone: line.isWarning ? "warning" : "plain",
            text: gt`${{ line: line.text }} · written in code`,
          }}
          machine={props.machine}
        />
      }
      onPress={() => navigation.navigate("CodeWorkflow", { environmentId, workflow: name })}
    />
  );
}

function MachineCode(props: {
  readonly machine: EnvironmentAutomations;
  readonly isNamed: boolean;
}) {
  const { environmentId, label } = props.machine;
  return (
    <CodeWorkflowRows
      environmentId={environmentId}
      label={label}
      withFiles
      renderRow={(code, hasLatestRuns) => (
        <CodeRow
          environmentId={environmentId}
          code={code}
          hasLatestRuns={hasLatestRuns}
          machine={props.isNamed ? label : null}
        />
      )}
    />
  );
}

/** The way to the scheduled tasks, until they are automations too. */
function ScheduledTasksRow() {
  const gt = useGT();
  const navigation = useNavigation();
  const active = useActiveScheduledTaskCount();
  if (useHiddenInDemo()("SettingsScheduledTasks")) return null;
  return (
    <View style={{ paddingTop: 16 }}>
      <NdRow
        icon="calendar.badge.clock"
        title={gt`Scheduled tasks`}
        trailing={
          active === null || active === 0
            ? undefined
            : gt`${plural({ count: active }, { one: part`${{ count: active }} active`, other: part`${{ count: active }} active` })}`
        }
        chevron
        onPress={() => navigation.navigate("SettingsScheduledTasks")}
      />
    </View>
  );
}

function Section(props: {
  readonly title: string;
  readonly isShown: boolean;
  readonly children: ReactNode;
}) {
  return props.isShown ? (
    <View>
      <NdSectionTitle>{props.title}</NdSectionTitle>
      {props.children}
    </View>
  ) : null;
}

function Lists(props: { readonly machines: ReadonlyArray<EnvironmentAutomations> }) {
  const gt = useGT();
  const { machines } = props;
  const isNamed = machines.length > 1;
  const known = useKnownBots();
  const view = useSpaceView();
  const proposals = useAutomationProposals().filter(({ environmentId, proposal }) =>
    isInOpenSpace(view, spaceRefOfBot(view, environmentId, proposal.botId)),
  );
  const isHere = useIsInboxEntryHere();
  const waiting = useAutomationInbox().waiting.filter((entry) =>
    isHere({ ...entry, source: "automation" }),
  );
  const listed = machines.flatMap((machine) => (machine.kind === "listed" ? [machine] : []));
  const labelOf = (id: EnvironmentId) =>
    isNamed ? (machines.find(({ environmentId }) => environmentId === id)?.label ?? null) : null;
  const entries = listed.flatMap(({ environmentId, label, list }) =>
    list.automations.map((automation): Listed => ({
      environmentId,
      automation,
      machine: isNamed ? label : null,
    })),
  );
  const approvals = waiting.flatMap(({ environmentId, item }) =>
    item.kind === "approval" ? [{ environmentId, item }] : [],
  );
  const active = entries.filter(({ automation }) => automation.enabled);
  const paused = entries.filter(({ automation }) => isPausedAutomation(automation));
  const drafts = entries.filter(
    ({ automation }) => !automation.enabled && !isPausedAutomation(automation),
  );
  const rows = (shown: ReadonlyArray<Listed>) =>
    shown.map((entry) => (
      <AutomationRow key={`${entry.environmentId}/${entry.automation.id}`} entry={entry} />
    ));
  const first = known.entries[0];
  // Counts the workflows written in code too, whose rows come right after the active ones.
  const activeCount = useActiveAutomationCount();
  // Each machine whose list came says it has none; the others say why theirs is not here.
  const isEmpty =
    entries.length + proposals.length + (activeCount ?? 1) === 0 &&
    listed.length === machines.length &&
    listed.every(({ isStale }) => !isStale);
  return (
    <>
      {machines.map((machine) => (
        <MachineNotices key={machine.environmentId} machine={machine} isNamed={isNamed} />
      ))}
      <Section title={gt`To approve`} isShown={proposals.length + approvals.length > 0}>
        {proposals.map((entry) => (
          <ProposalRow
            key={`${entry.environmentId}/${entry.proposal.id}`}
            entry={entry}
            machine={labelOf(entry.environmentId)}
          />
        ))}
        {approvals.map(({ environmentId, item }) => (
          <ApprovalRow
            key={`${environmentId}/${item.id}`}
            environmentId={environmentId}
            item={item}
            automation={
              entries.find(
                (entry) =>
                  entry.environmentId === environmentId &&
                  entry.automation.id === item.automationId,
              )?.automation
            }
            machine={labelOf(environmentId)}
          />
        ))}
      </Section>
      <Section
        title={gt({ context: "automations that are on" })`Active`}
        isShown={active.length > 0 || (activeCount ?? 0) > 0}
      >
        {rows(active)}
      </Section>
      {machines.map((machine) => (
        <MachineCode key={machine.environmentId} machine={machine} isNamed={isNamed} />
      ))}
      <Section
        title={gt({ context: "automations that are paused" })`Paused`}
        isShown={paused.length > 0}
      >
        {rows(paused)}
      </Section>
      <Section
        title={gt({ context: "automations not published yet" })`Drafts`}
        isShown={drafts.length > 0}
      >
        {rows(drafts)}
      </Section>
      {isEmpty ? (
        <View style={{ paddingVertical: 48 }}>
          <NdEmptyState
            face={
              first === undefined ? undefined : (
                <BotFace
                  environmentId={first.environmentId}
                  bot={first.bot}
                  mood="idle"
                  size={ND.emptyFace}
                />
              )
            }
          >
            {view.open === null
              ? gt`Nothing runs yet. Create an automation on a computer, and it shows here.`
              : gt`Only what belongs to ${{ space: view.open.name }} shows here.`}
          </NdEmptyState>
        </View>
      ) : null}
      {listed
        .filter(({ isAway, list }) => !isAway && list.automations.some(({ enabled }) => enabled))
        .map((machine) => (
          <MachinePause key={machine.environmentId} machine={machine} isNamed={isNamed} />
        ))}
      <ScheduledTasksRow />
    </>
  );
}

/** The automations of every machine: what waits for its owner, what is on, what is paused. */
export function AutomationsPage() {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const machines = useAutomations();
  const isReady = useConnectionsReady();
  return (
    <RowFormSurface>
      <View className="flex-1 bg-nd-canvas">
        <AppBar
          title={gt`Automations`}
          onBack={() => {
            if (navigation.canGoBack()) navigation.goBack();
          }}
        />
        {isReady && machines.length === 0 ? (
          <NdEmptyState>{gt`Connect an environment to see its automations.`}</NdEmptyState>
        ) : (
          <ScreenScrollView
            contentInsetAdjustmentBehavior="automatic"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
          >
            <Lists machines={machines} />
          </ScreenScrollView>
        )}
      </View>
    </RowFormSurface>
  );
}
