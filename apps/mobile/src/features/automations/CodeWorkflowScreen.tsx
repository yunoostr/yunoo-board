import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { historyRun } from "@yunoo/client-runtime/historyPages";
import { isEnvironmentAway } from "@yunoo/client-runtime/state/inbox";
import {
  allWorkflowRunNodes,
  codeWorkflows,
  groupWorkflowRuns,
  listedWorkflowRuns,
  type WorkflowRunNode,
} from "@yunoo/client-runtime/workflows";
import { EnvironmentId, isManagedSettingPath } from "@yunoo/contracts";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useCodeRunLine, useCodeWorkflowLine } from "./codeWorkflowText";
import { HistoryLines, HistoryPages, HistoryTitle } from "./HistoryPages";

export type CodeWorkflowParams = {
  readonly environmentId: string;
  readonly workflow: string;
};

/** Each time the workflow ran, latest first. */
function History(props: {
  readonly environmentId: EnvironmentId;
  readonly workflow: string;
  /** The runs of the live list, which know what waits on a person. */
  readonly nodes: ReadonlyMap<string, WorkflowRunNode>;
  /** The server gives every run it keeps. An older one only has its live list. */
  readonly keepsAll: boolean;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const lineText = useCodeRunLine();
  const { environmentId, nodes, workflow } = props;
  const [withSkipped, setWithSkipped] = useState(false);
  const lineOf = ({ run }: ReturnType<typeof historyRun>) => ({
    ...lineText(nodes.get(run.runId) ?? { run, children: [], questions: [] }),
    onOpen: () => navigation.navigate("WorkflowRun", { environmentId, runId: run.runId }),
  });
  const skippedToggle = (count: number) =>
    count === 0 ? null : (
      <View className="items-start px-5 pt-2">
        <Button
          size="compact"
          label={withSkipped ? gt`Hide skipped` : gt`Show ${{ count }} skipped`}
          onPress={() => setWithSkipped(!withSkipped)}
        />
      </View>
    );
  if (!props.keepsAll) {
    const own = [...nodes.values()]
      .map(({ run }) => run)
      .filter((run) => run.workflow === workflow)
      .sort((left, right) => right.startedAt.localeCompare(left.startedAt));
    const { runs, skipped } = listedWorkflowRuns(own, withSkipped);
    return (
      <View>
        <HistoryTitle />
        {skippedToggle(skipped)}
        <HistoryLines entries={runs.map(historyRun)} lineOf={lineOf} />
        <Text textRole="caption" className="px-5 pt-5 text-foreground-muted">
          <T>
            Older runs may be missing here. Update Yunoo on the machine they ran on to see them all.
          </T>
        </Text>
      </View>
    );
  }
  return (
    <HistoryPages
      key={String(withSkipped)}
      pageOf={({ before, until }) =>
        serverEnvironment.workflowHistory({
          environmentId,
          input: {
            workflow,
            ...(before === undefined ? {} : { before }),
            ...(until === undefined ? {} : { until }),
            ...(withSkipped ? { withSkipped } : {}),
          },
        })
      }
      resultOf={({ entries, next }) => ({ entries: entries.map(historyRun), next })}
      lineOf={lineOf}
      top={({ skipped }) => skippedToggle(skipped)}
    />
  );
}

/** A workflow written in code: how it goes, and each time it ran. */
export function CodeWorkflowScreen({ route }: StaticScreenProps<CodeWorkflowParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const name = route.params.workflow;
  const { presentation } = useEnvironmentPresentation(environmentId);
  const machine = presentation?.entry.target.label ?? "";
  const isAway = presentation !== null && isEnvironmentAway(presentation.connection.phase);
  const config = useEnvironmentServerConfig(environmentId);
  const isAllowed = config?.settings.workflowsEnabled === true;
  const policy = config?.managedPolicy;
  const live = useEnvironmentQuery(
    isAllowed ? serverEnvironment.workflowsLive({ environmentId, input: {} }) : null,
  );
  const code =
    live.data === null
      ? undefined
      : codeWorkflows(live.data).find(({ workflow }) => workflow.name === name);
  const keepsAll = config?.environment.capabilities.workflowHistory === true;
  const line = useCodeWorkflowLine();
  const said = code === undefined ? null : line(code, keepsAll);
  const nodes = new Map<string, WorkflowRunNode>();
  if (live.data !== null) {
    const { questions, runs } = live.data;
    for (const node of allWorkflowRunNodes(groupWorkflowRuns([], runs, questions))) {
      nodes.set(node.run.runId, node);
    }
  }
  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={name}
        subtitle={machine === "" ? null : machine}
        onBack={() => {
          if (navigation.canGoBack()) navigation.goBack();
        }}
      />
      {presentation === null ? (
        <EmptyState
          variant="plain"
          title={gt`This workflow is not here`}
          detail={gt`It is on an environment this app is not connected to.`}
        />
      ) : config !== null && !isAllowed ? (
        <EmptyState
          variant="plain"
          title={gt`Workflow files`}
          detail={
            isManagedSettingPath(policy, "workflowsEnabled")
              ? gt`${{ organization: policy?.organization ?? "" }} keeps workflows off on ${{ name: machine }}.`
              : gt`The workflow files are stopped until you allow them on a computer.`
          }
        />
      ) : live.data === null ? (
        isAway || live.error !== null ? (
          <EmptyState
            variant="plain"
            title={gt`The history could not be read.`}
            detail={live.error ?? gt`${{ machine }} did not answer.`}
          />
        ) : (
          <View className="flex-1 items-center justify-center">
            <AppActivityIndicator />
          </View>
        )
      ) : (
        <ScreenScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-6 pt-3"
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        >
          <View className="gap-1 px-5">
            <Text textRole="caption" className="text-foreground-muted">
              {gt`written in code`}
            </Text>
            {said === null ? null : (
              <Text
                accessibilityLiveRegion="polite"
                textRole="footnote"
                className={said.isWarning ? "text-warning-foreground" : "text-foreground-muted"}
              >
                {said.text}
              </Text>
            )}
            {isAway ? (
              <Text textRole="footnote" className="text-foreground-muted">
                {gt`${{ machine }} is offline. Its items may be out of date.`}
              </Text>
            ) : null}
          </View>
          <History
            environmentId={environmentId}
            workflow={name}
            nodes={nodes}
            keepsAll={keepsAll}
          />
        </ScreenScrollView>
      )}
    </View>
  );
}
