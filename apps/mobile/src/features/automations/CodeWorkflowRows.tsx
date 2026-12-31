import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { areWorkflowFilesToAllow } from "@yunoo/client-runtime/state/codeWorkflows";
import { type CodeWorkflow, workflowRunAsking } from "@yunoo/client-runtime/workflows";
import { AuthFilesystemReadScope, type EnvironmentId } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react-native";
import { Fragment, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { CodeIcon as DrawnCodeIcon } from "../../icons";
import { type MachineCodeWorkflows, useMachineCodeWorkflows } from "../../state/code-workflows";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScopeDenied } from "../../state/session";
import { useCodeWorkflowLine } from "./codeWorkflowText";

/** The mark of what is written in code. */
export function CodeIcon(props: { readonly size?: number }) {
  const { color } = useResolveClassNames("text-foreground");
  return <DrawnCodeIcon size={props.size ?? 22} color={color} />;
}

/** A workflow written in code, among the automations: nothing here pauses or changes it. */
function CodeWorkflowRow(props: {
  readonly environmentId: EnvironmentId;
  readonly code: CodeWorkflow;
  readonly hasLatestRuns: boolean;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { code, environmentId } = props;
  const { needsYou, workflow } = code;
  const line = useCodeWorkflowLine()(code, props.hasLatestRuns);
  const canAnswer = useAtomValue(
    serverEnvironment.answerWorkflowQuestion.permissionAtom(environmentId),
  );
  const asking = needsYou === null ? undefined : workflowRunAsking(needsYou);
  // The run that asks, which can be one it started: its question is answered there.
  const run = (asking ?? needsYou)?.run.runId;
  const isReply = asking !== undefined && canAnswer;
  const written = gt`written in code`;
  return (
    <View className="border-b border-border-subtle">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${workflow.name}, ${written}, ${line.text}`}
        onPress={() =>
          navigation.navigate("CodeWorkflow", { environmentId, workflow: workflow.name })
        }
        className="flex-row gap-3 px-5 py-3 active:bg-subtle"
      >
        <View className="size-6 items-center justify-center">
          <CodeIcon />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row flex-wrap items-start justify-between gap-x-3">
            <Text textRole="body" className="min-w-0 shrink text-foreground">
              {workflow.name}
            </Text>
            <Text textRole="caption" className="pt-0.5 text-foreground-muted">
              {written}
            </Text>
          </View>
          <Text
            textRole="footnote"
            className={line.isWarning ? "text-warning-foreground" : "text-foreground-muted"}
          >
            {line.text}
          </Text>
        </View>
      </Pressable>
      {/* Beside the row, not in it: a screen reader does not reach a button inside a button. */}
      {run === undefined ? null : (
        <View className="pb-3 pl-14 pr-5">
          <Button
            size="compact"
            label={isReply ? gt`Reply` : gt`See the run`}
            accessibilityLabel={
              isReply
                ? gt`Reply to ${{ automation: workflow.name }}`
                : gt`See the run of ${{ automation: workflow.name }}`
            }
            onPress={() => navigation.navigate("WorkflowRun", { environmentId, runId: run })}
          />
        </View>
      )}
    </View>
  );
}

function Note(props: { readonly isWarning?: boolean; readonly children: ReactNode }) {
  return (
    <Text
      textRole="footnote"
      className={
        props.isWarning === true
          ? "px-5 py-3 text-warning-foreground"
          : "px-5 py-3 text-foreground-muted"
      }
    >
      {props.children}
    </Text>
  );
}

/** What is in the workflow files of a machine that runs none; nothing to who may not read them. */
function useStoppedFiles(environmentId: EnvironmentId, areStopped: boolean) {
  const cannotRead = useEnvironmentScopeDenied(environmentId, AuthFilesystemReadScope);
  const query = useEnvironmentQuery(
    cannotRead || !areStopped
      ? null
      : serverEnvironment.workflowFilesReview({ environmentId, input: {} }),
  );
  return cannotRead ? null : query;
}

/** Whether the workflow files of a machine wait for a person to allow them. */
export function useHasFilesToAllow(
  environmentId: EnvironmentId,
  machine: MachineCodeWorkflows | null,
) {
  const review = useStoppedFiles(environmentId, machine?.kind === "stopped")?.data ?? null;
  return review !== null && areWorkflowFilesToAllow(review);
}

/**
 * The workflow files of a machine that runs none until a person allows them, which is done where
 * they can be read. Nothing when there is no file and no unfinished run.
 */
function StoppedFiles(props: { readonly environmentId: EnvironmentId; readonly label: string }) {
  const gt = useGT();
  const query = useStoppedFiles(props.environmentId, true);
  const review = query?.data ?? null;
  if (query === null || (review === null && query.error === null)) return null;
  if (review === null) return <Note isWarning>{gt`The workflow files could not be read`}</Note>;
  const { offBy, unfinishedRuns: count } = review;
  // Neither a folder nor a count that could not be read says that there is nothing.
  if (review.digest !== null && review.files.length === 0 && count === 0) return null;
  if (offBy !== null) {
    return (
      <Note>{gt`${{ organization: offBy }} keeps workflows off on ${{ name: props.label }}.`}</Note>
    );
  }
  return (
    <Note isWarning>
      {count === null || count === 0
        ? gt`The workflow files are stopped until you allow them on a computer.`
        : gt`${plural(
            { count },
            {
              one: part`The workflow files are stopped until you allow them on a computer, with ${{ count }} unfinished run.`,
              other: part`The workflow files are stopped until you allow them on a computer, with ${{ count }} unfinished runs.`,
            },
          )}`}
    </Note>
  );
}

/** The workflows written in code a machine has to show. */
export const codeOf = (machine: MachineCodeWorkflows | null): ReadonlyArray<CodeWorkflow> =>
  machine?.kind === "allowed" ? machine.from.workflows : [];

/** The workflows written in code of a machine, and what keeps some of them from showing. */
export function CodeWorkflowRows(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** Whether what the files themselves are up to is told too. */
  readonly withFiles: boolean;
  /** Draws a workflow in place of the usual row. */
  readonly renderRow?: (code: CodeWorkflow, hasLatestRuns: boolean) => ReactNode;
}) {
  const gt = useGT();
  const { environmentId, label, withFiles } = props;
  const machine = useMachineCodeWorkflows(environmentId);
  if (machine === null) return null;
  if (machine.kind === "stopped") {
    return withFiles ? <StoppedFiles environmentId={environmentId} label={label} /> : null;
  }
  const { hasFileProblem, hasLatestRuns, state, workflows } = machine.from;
  return (
    <>
      {workflows.map((code) =>
        props.renderRow === undefined ? (
          <CodeWorkflowRow
            key={code.workflow.name}
            environmentId={environmentId}
            code={code}
            hasLatestRuns={hasLatestRuns}
          />
        ) : (
          <Fragment key={code.workflow.name}>{props.renderRow(code, hasLatestRuns)}</Fragment>
        ),
      )}
      {!withFiles ? null : state === "unread" ? (
        <Note isWarning>
          {gt`The workflows written in code on ${{ machine: label }} could not be read.`}
        </Note>
      ) : hasFileProblem ? (
        <Note isWarning>
          {gt`Something is wrong with the workflow files on ${{ machine: label }}.`}
        </Note>
      ) : null}
    </>
  );
}
