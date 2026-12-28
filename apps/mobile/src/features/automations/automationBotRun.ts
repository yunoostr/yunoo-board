import { withAsksBelow, workflowWaitsFor } from "@yunoo/client-runtime/workflows";
import {
  AutomationBotResult,
  AutomationPromptResult,
  EnvironmentId,
  ThreadId,
  type WorkflowRunDetail,
  type WorkflowRunSubject,
} from "@yunoo/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";

import { useThreadShell } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";

/** A thread as the run names it; with no environment, it is on the run's own. */
interface StepThread {
  readonly environmentId: string | null;
  readonly threadId: string;
}

/** What a bot's step did on a run. */
export interface BotStepRun {
  readonly status: "working" | "waiting" | "done" | "failed";
  readonly thread: StepThread | null;
  /** What it answered, once it is done. */
  readonly result: AutomationBotResult | null;
}

const asResult = Schema.decodeUnknownOption(AutomationBotResult);

export const botStepRun = (detail: WorkflowRunDetail, stepId: string): BotStepRun | null => {
  const worked = detail.steps.find((step) => step.name === stepId && step.kind === "agent");
  if (worked === undefined) return null;
  const uses = detail.steps.find((step) => step.name === `${stepId}/uses`);
  return {
    status:
      worked.status === "failed"
        ? "failed"
        : worked.status === "completed"
          ? "done"
          : detail.run.detail === `asks ${stepId}`
            ? "waiting"
            : "working",
    thread:
      worked.threadId === null
        ? null
        : { environmentId: worked.environmentId, threadId: worked.threadId },
    result: Option.getOrNull(asResult(uses?.result)),
  };
};

const asPromptResult = Schema.decodeUnknownOption(AutomationPromptResult);

/** The thread a scheduled task's prompt went to, once it did. */
export const promptThread = (result: Schema.Json | undefined): StepThread | null =>
  Option.match(asPromptResult(result), {
    onNone: () => null,
    onSome: ({ threadId }) => ({ environmentId: null, threadId }),
  });

/** An answer a bot gave, in words; null for one left empty. */
export function useGivenText() {
  const gt = useGT();
  return (value: Schema.Json | undefined) =>
    value === undefined || value === null || value === ""
      ? null
      : value === true || value === "true"
        ? gt`Yes`
        : value === false || value === "false"
          ? gt`No`
          : typeof value === "object"
            ? JSON.stringify(value)
            : String(value);
}

const issueKey = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, Schema.String, Schema.String])),
);
const pullRequestKey = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, Schema.Number])),
);

/** How people name an issue or a pull request a run touched: "YB-498", "me/app#7". */
export const itemName = (subject: Pick<WorkflowRunSubject, "kind" | "key" | "title">) => {
  if (subject.kind === "pullRequest") {
    return Option.match(pullRequestKey(subject.key), {
      onNone: () => subject.title,
      onSome: ([, repository, number]) => `${repository}#${number}`,
    });
  }
  return Option.match(issueKey(subject.key), {
    onNone: () => subject.title,
    // A repository's issue is a number in it; a tracker's has its own key, such as "YB-498".
    onSome: ([, , scope, key]) => (/^\d+$/.test(key) ? `${scope}#${key}` : key),
  });
};

/** A run with its steps, as it happens. */
export function useRunDetail(environmentId: EnvironmentId, runId: string) {
  const query = useEnvironmentQuery(
    serverEnvironment.workflowRun({ environmentId, input: { runId } }),
  );
  const live = useEnvironmentQuery(
    serverEnvironment.workflowsLive({ environmentId, input: {} }),
  ).data;
  const detail = query.data === null ? null : withAsksBelow(query.data, live);
  // The server looks once a minute whether a bot at work asks something: its thread says so at once.
  const working = detail?.steps.find((step) => step.kind === "agent" && step.status === "running");
  const thread = useThreadShell(
    working === undefined || working.threadId === null
      ? null
      : {
          environmentId: EnvironmentId.make(working.environmentId ?? environmentId),
          threadId: ThreadId.make(working.threadId),
        },
  );
  // Its machine is off: what the thread was last known to do is from before.
  if (detail === null || workflowWaitsFor(detail.run) !== null) return { ...query, detail };
  if (working === undefined || thread === null) return { ...query, detail };
  const asks = thread.hasPendingUserInput || thread.hasPendingApprovals;
  return {
    ...query,
    detail: {
      ...detail,
      run: { ...detail.run, detail: `${asks ? "asks" : "agent"} ${working.name}` },
    },
  };
}
