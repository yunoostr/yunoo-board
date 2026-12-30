import { StackActions, type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { presentPendingBackgroundWork } from "@yunoo/client-runtime/state/thread-execution";
import {
  subagentThreadTarget,
  type SubagentThreadTarget,
  type ThreadSubagentOverviewRow,
} from "@yunoo/client-runtime/state/thread-subagents";
import { AuthOrchestrationOperateScope } from "@yunoo/contracts";
import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useSubagentStop } from "../../features/threads/SubagentStopButton";
import {
  type AgentsTarget,
  useSubagentElapsed,
  useThreadSubagentsOverview,
} from "../../features/threads/useThreadSubagents";
import { resolveSubagentRowPresentation } from "../../features/threads/threadAgentsPresentation";
import { ThreadWorkflowGroup } from "../../features/threads/ThreadWorkflowGroup";
import { useOpenLinkedThreadRead } from "../../features/threads/useOpenLinkedThread";
import { useThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { HideSystemBar } from "../HideSystemBar";
import { ND } from "../metrics";
import { NdEmptyState } from "../NdEmptyState";
import { NdRow, NdSectionTitle } from "../NdRow";
import { NdStateIcon } from "../NdStateIcon";
import { NdText } from "../NdText";
import { subagentState } from "./subagent-state";

/** Who works for a thread and what it left running, as a page. */
export function SubagentsScreen({ route }: StaticScreenProps<AgentsTarget>) {
  const gt = useGT();
  const navigation = useNavigation();
  const target = route.params;
  const thread = useThreadShell(scopeThreadRef(target.environmentId, target.threadId));
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar
        title={gt`Subagents`}
        subtitle={thread?.title}
        onBack={() => navigation.goBack()}
        hideBottomBorder
      />
      <SubagentsList target={target} over="page" />
    </View>
  );
}

/** The same, over the conversation it was asked from. */
export function SubagentsSheet(target: AgentsTarget) {
  const gt = useGT();
  return (
    <View collapsable={false} className="flex-1 bg-nd-sheet" style={{ paddingTop: 26 }}>
      <HideSystemBar />
      <NdText
        size="title"
        accessibilityRole="header"
        style={{ paddingHorizontal: ND.gutter, paddingBottom: 8 }}
      >
        {gt`Subagents`}
      </NdText>
      <SubagentsList target={target} over="sheet" />
    </View>
  );
}

type OpenSubagent = (child: SubagentThreadTarget, title: string | null) => void;

function useOpenSubagent(source: AgentsTarget, over: "page" | "sheet"): OpenSubagent {
  const navigation = useNavigation();
  const openLinkedRead = useOpenLinkedThreadRead();
  return (child, title) => {
    void Haptics.selectionAsync();
    // A sheet gives its place up, so that Back returns to the conversation under it.
    const replace = over === "sheet";
    if (child.linked !== undefined) {
      openLinkedRead(child, child.linked, title, { source, replace, fromAgents: true });
      return;
    }
    const params = { environmentId: child.environmentId, threadId: child.threadId };
    navigation.dispatch(
      replace ? StackActions.replace("Thread", params) : StackActions.push("Thread", params),
    );
  };
}

function SubagentsList(props: { readonly target: AgentsTarget; readonly over: "page" | "sheet" }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { target } = props;
  const { environmentId } = target;
  const { overview, reach } = useThreadSubagentsOverview(target);
  const open = useOpenSubagent(target, props.over);
  const row = (subagent: ThreadSubagentOverviewRow) => (
    <SubagentRow
      key={subagent.key}
      environmentId={environmentId}
      row={subagent}
      reach={reach}
      tickSeconds={overview.liveCount > 0}
      onOpen={open}
    />
  );
  const background = useBackgroundWork(target);
  return (
    <ScreenScrollView
      nestedScrollEnabled
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      className="flex-1"
      contentContainerStyle={{ flexGrow: 1, paddingBottom: Math.max(insets.bottom, 10) + 8 }}
    >
      {overview.rows.length === 0 && background.length === 0 ? (
        <NdEmptyState>{gt`No agents yet`}</NdEmptyState>
      ) : null}
      {overview.rows.map((agent) =>
        agent.workflowGroup !== null && agent.subagent !== null ? (
          <View key={agent.key} style={{ paddingHorizontal: ND.bubbleGutter }}>
            <ThreadWorkflowGroup
              environmentId={environmentId}
              subagent={agent.rawSubagent ?? agent.subagent}
              group={agent.workflowGroup}
              memberDescendants={overview.workflowMemberDescendants}
              renderDescendant={row}
              onOpen={(threadId) => open({ environmentId, threadId }, null)}
            />
          </View>
        ) : (
          row(agent)
        ),
      )}
      {background.length === 0 ? null : <BackgroundWork target={target} items={background} />}
    </ScreenScrollView>
  );
}

function SubagentRow(props: {
  readonly environmentId: AgentsTarget["environmentId"];
  readonly row: ThreadSubagentOverviewRow;
  readonly reach: ReturnType<typeof useThreadSubagentsOverview>["reach"];
  readonly tickSeconds: boolean;
  readonly onOpen: OpenSubagent;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { row, reach, environmentId } = props;
  const { subagent, childShell, childThreadId } = row;
  const state = subagentState(row);
  const elapsed = useSubagentElapsed(row, props.tickSeconds);
  const stop = useSubagentStop({
    environmentId,
    subagent: row.rawSubagent ?? subagent,
    childThreadId,
    childShell,
    active: row.active,
    stopTarget: row.stopTarget,
  });
  if (subagent === null && childShell === null) return null;
  const target =
    subagent !== null
      ? subagentThreadTarget(subagent, environmentId, reach.ownConnection, reach.isLinked)
      : childThreadId === null
        ? null
        : { environmentId, threadId: childThreadId };
  const shown = resolveSubagentRowPresentation(
    subagent ?? {
      title: childShell?.title ?? null,
      prompt: "",
      status: row.status,
      result: null,
      childThreadId,
    },
    target !== null,
    messages,
  );
  const line =
    state.needs === "approval"
      ? gt`Waits for your approval`
      : state.needs === "answer"
        ? gt`Waits for your answer`
        : state.dot === "working"
          ? elapsed === null
            ? shown.statusLabel
            : gt`For ${{ time: elapsed }}`
          : (shown.detail ?? shown.statusLabel);
  const subtitle =
    shown.runsOn === null
      ? line
      : [line, gt`on ${{ machine: shown.runsOn }}`].filter(Boolean).join(" · ");
  // Its own thread has a button to stop it; without one, or read from afar, it is stopped here.
  const stopsHere = stop !== null && (target === null || target.linked !== undefined);
  return (
    <View
      className="flex-row items-center"
      style={row.depth > 0 ? { paddingLeft: Math.min(row.depth, 4) * ND.iconColumn } : undefined}
    >
      <View className="min-w-0 flex-1">
        <NdRow
          leading={<NdStateIcon state={{ dot: state.dot, detail: null, connection: null }} />}
          title={shown.title}
          subtitle={
            <NdText size="secondary" className="mt-px text-nd-muted" numberOfLines={2}>
              {subtitle}
            </NdText>
          }
          chevron={target !== null && !stopsHere}
          accessibilityLabel={`${shown.title}, ${shown.statusLabel}, ${subtitle}`}
          onPress={target === null ? undefined : () => props.onOpen(target, shown.title)}
        />
      </View>
      {stopsHere ? <StopText {...stop} /> : null}
    </View>
  );
}

/** « Stop », at the end of a row that already does something else, or nothing. */
function StopText(props: {
  readonly ask: () => void;
  readonly busy: boolean;
  readonly accessibilityLabel: string;
}): ReactNode {
  const gt = useGT();
  return (
    <NdText
      size="secondary"
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled: props.busy }}
      onPress={props.busy ? undefined : props.ask}
      className="shrink-0 py-3 text-nd-faint"
      style={{ paddingHorizontal: ND.gutter }}
    >
      {props.busy ? gt`Stopping...` : gt({ context: "verb, button" })`Stop`}
    </NdText>
  );
}

const KIND_LABELS = {
  command: msg({ context: "noun, a running shell command" })`Command`,
  monitor: msg({ context: "noun, a background watcher task" })`Monitor`,
  background_task: msg("Background task"),
} as const;

/** What runs behind the conversation, without the subagents, which have their rows already. */
function useBackgroundWork(target: AgentsTarget) {
  const messages = useMessages();
  const thread = useThreadShell(scopeThreadRef(target.environmentId, target.threadId));
  const items = presentPendingBackgroundWork(thread?.pendingBackgroundTasks ?? [], messages)?.items;
  return (items ?? []).flatMap(({ taskId, kind, label }) =>
    kind === "subagent" ? [] : [{ taskId, kind, label }],
  );
}

function BackgroundWork(props: {
  readonly target: AgentsTarget;
  readonly items: ReturnType<typeof useBackgroundWork>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { environmentId, threadId } = props.target;
  const canStop = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const interrupt = useAtomCommand(threadEnvironment.interruptTurn, "background work stop");
  const [stopping, setStopping] = useState(false);
  const single = props.items.length === 1;
  const stop = () =>
    Dialog.confirm({
      title: gt`Stop background work?`,
      message: gt`Everything this thread is running stops.`,
      confirmText: gt({ context: "verb, confirm button" })`Stop`,
      destructive: true,
      onConfirm: () => {
        setStopping(true);
        void interrupt({ environmentId, input: { threadId } }).finally(() => setStopping(false));
      },
    });
  const button = canStop ? (
    <StopText ask={stop} busy={stopping} accessibilityLabel={gt`Stop background work`} />
  ) : null;
  return (
    <>
      <NdSectionTitle>{gt`In the background`}</NdSectionTitle>
      {props.items.map((item) => (
        <View key={item.taskId} className="flex-row items-center">
          <View className="min-w-0 flex-1">
            <NdRow
              icon={item.kind === "monitor" ? "clock" : "terminal"}
              title={item.label}
              subtitle={messages(KIND_LABELS[item.kind])}
            />
          </View>
          {single ? button : null}
        </View>
      ))}
      {single || button === null ? null : (
        <NdRow
          icon="xmark"
          title={stopping ? gt`Stopping...` : gt`Stop everything`}
          disabled={stopping}
          onPress={stop}
        />
      )}
    </>
  );
}
